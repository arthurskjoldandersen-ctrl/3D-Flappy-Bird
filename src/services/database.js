/**
 * ============================================================================
 * LIVE AUTO-UPDATING PLAYER & LEADERBOARD DATABASE SERVICE
 * ============================================================================
 * Features:
 * - Stores all player accounts, records, Top 100 multi-entry runs, and sessions
 *   in human-readable `data/db.json` (with automatic `data/seed-db.json` backup).
 * - Automatically updates `databaseStatus`, `playerRecordsOverview`, and
 *   `activityFeed` whenever players:
 *     1. Log in / Quick-switch accounts (tracks login count, timestamp & status)
 *     2. Register a new account
 *     3. Achieve a NEW BEST score in Easy, Medium, or Hard mode!
 *     4. Complete a verified run or change skins
 * - Supports live manual editing of `data/db.json` OR editing via the built-in
 *   Database Manager UI (`/database`): if you change a player's record in
 *   `playerRecordsOverview` or `users`, it automatically syncs to the
 *   leaderboards and player profile!
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const IS_CF_WORKER = Boolean(
  typeof globalThis !== 'undefined' &&
  (globalThis.__FLAPPY_CF_WORKER__ || (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers'))
);

function isCfWorker() {
  return IS_CF_WORKER || Boolean(typeof globalThis !== 'undefined' && globalThis.__FLAPPY_CF_WORKER__);
}

let cfDbDirty = false;
let cfRunsDirty = true;
let cfFlushUrgent = false;
let cfLastFlushAt = 0;
const CF_DEFERRED_FLUSH_INTERVAL_MS = 30 * 1000;

/**
 * Centralized storage retention limits — keeps database JSON files small enough
 * for fast GitHub pushes & Cloudflare Workers Free Tier without losing any
 * player accounts, personal bests, or Top 100 / Weekly / Daily leaderboard entries.
 */
const DB_RETENTION_LIMITS = {
  maxTopVisibleAllTimePerMode: 100, // Always preserve the entire public All-Time Top 100 leaderboard
  maxTopVisibleWeeklyPerMode: 50,   // Preserve Top 50 visible runs in the active Weekly window
  maxTopVisibleDailyPerMode: 50,    // Preserve Top 50 visible runs in the active Daily window
  maxHistoricalRunsPerPlayer: 3,    // Keep each player's #1 PB + top 3 visible runs per mode (was 100!)
  maxWeeklyRunsPerPlayer: 3,        // Keep up to top 3 visible runs per player in the active Weekly window
  maxDailyRunsPerPlayer: 3,         // Keep up to top 3 visible runs per player in the active Daily window
  maxTotalRunsPerMode: 350,         // Hard cap per mode (max 1,400 runs across all 4 modes instead of 11,500+)
  maxActivityFeed: 80,              // Was 250
  maxLoginHistory: 100,             // Was 500
  maxUserLoginHistory: 10,          // Was 50
  maxOverviewLoginHistory: 10,      // Was 30
  maxChatMessages: 100,             // Was 200
  maxDuelMatchHistory: 100,         // Was 500
  maxDuelHighScores: 100,           // Was 200
  maxFeedbackSubmissions: 150,      // Was 300
  maxBackups: 1                     // Was 3 (keep only 1 latest local backup snapshot)
};

const ROOT_DATA_DIR = IS_CF_WORKER ? '/data' : path.join(__dirname, '..', '..', 'data');
const DATA_DIR = (!IS_CF_WORKER && process.env.DATA_DIR) ? path.resolve(process.env.DATA_DIR) : ROOT_DATA_DIR;
const DB_FILE = path.join(DATA_DIR, 'db.json');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const TEMPLATE_FILE = IS_CF_WORKER ? '/default-db-template.json' : path.join(__dirname, '..', 'config', 'default-db-template.json');
const SEED_FILE = path.join(ROOT_DATA_DIR, 'seed-db.json');

let BUNDLED_DEFAULT_TEMPLATE = null;
try {
  BUNDLED_DEFAULT_TEMPLATE = require('../config/default-db-template.json');
} catch (_) {}

if (!IS_CF_WORKER) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
  }
}

let BIRD_SKINS = [];
let PIPE_SKINS = [];
let BACKGROUND_SKINS = [];
let BACKGROUND_CASES = [];
let LEADERBOARD_SKINS = [];
const LEADERBOARD_SKIN_MAP = new Map();
const BACKGROUND_SKIN_IDS = new Set();
const VALID_QUEST_IDS = new Set();
try {
  const skinsModule = require('../../public/js/skins-data.js');
  BIRD_SKINS = skinsModule.BIRD_SKINS || [];
  PIPE_SKINS = skinsModule.PIPE_SKINS || [];
  BACKGROUND_SKINS = skinsModule.BACKGROUND_SKINS || [];
  BACKGROUND_CASES = skinsModule.BACKGROUND_CASES || [];
  LEADERBOARD_SKINS = skinsModule.LEADERBOARD_SKINS || BIRD_SKINS.filter(s => s && s.reqMode === 'leaderboard');
  for (const lb of LEADERBOARD_SKINS) {
    if (lb && lb.id) LEADERBOARD_SKIN_MAP.set(String(lb.id), lb);
  }
  for (const b of BACKGROUND_SKINS) {
    if (b && b.id) BACKGROUND_SKIN_IDS.add(String(b.id));
  }
  for (const s of [...BIRD_SKINS, ...PIPE_SKINS]) {
    if (s && s.pokeQuestId) VALID_QUEST_IDS.add(String(s.pokeQuestId));
    if (s && s.trollQuestId) VALID_QUEST_IDS.add(String(s.trollQuestId));
  }
} catch (_) {}

const ALL_MODES = ['easy', 'medium', 'hard', 'extreme'];
const EXTREME_UNLOCK_REQS = { easy: 40, medium: 20, hard: 15 };

function hasNaturallyUnlockedExtremeMode(user) {
  if (!user || typeof user !== 'object') return false;
  const r = user.records || {};
  return (
    (Number(r.easy) || 0) >= EXTREME_UNLOCK_REQS.easy &&
    (Number(r.medium) || 0) >= EXTREME_UNLOCK_REQS.medium &&
    (Number(r.hard) || 0) >= EXTREME_UNLOCK_REQS.hard
  );
}

function hasUnlockedExtremeMode(user) {
  if (!user || typeof user !== 'object') return false;
  if (user.extremeAccessGranted) return true;
  return hasNaturallyUnlockedExtremeMode(user);
}

/**
 * Safely merges client-synced Career Stats & Meme/Pokémon Quest progress onto a user record
 * using monotonic max/union so quest-unlocked skins persist across devices & /api/skin validation.
 * Never alters verified `user.records` best scores.
 */
function mergeUserProgressionData(user, payload = {}, shouldSave = false) {
  if (!user || !payload || typeof payload !== 'object') return false;
  let changed = false;

  if (payload.careerStats && typeof payload.careerStats === 'object') {
    const src = payload.careerStats;
    if (!user.careerStats || typeof user.careerStats !== 'object') {
      user.careerStats = {
        totalRuns: 0,
        totalScore: 0,
        totalFlaps: 0,
        lastScore: 0,
        lastMode: 'medium',
        modes: {
          easy: { runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 },
          medium: { runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 },
          hard: { runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 },
          extreme: { runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 }
        }
      };
      changed = true;
    }
    const cs = user.careerStats;
    const clampInt = (v, maxVal = 10000000) => Math.max(0, Math.min(maxVal, Math.floor(Number(v) || 0)));
    for (const k of ['totalRuns', 'totalScore', 'totalFlaps']) {
      const nextVal = clampInt(src[k]);
      if (nextVal > (Number(cs[k]) || 0)) {
        cs[k] = nextVal;
        changed = true;
      }
    }
    if (src.lastScore !== undefined && Number.isFinite(Number(src.lastScore))) {
      const ls = clampInt(src.lastScore, 10000);
      if (cs.lastScore !== ls) { cs.lastScore = ls; changed = true; }
    }
    if (typeof src.lastMode === 'string' && ALL_MODES.includes(src.lastMode) && cs.lastMode !== src.lastMode) {
      cs.lastMode = src.lastMode;
      changed = true;
    }
    if (src.modes && typeof src.modes === 'object') {
      if (!cs.modes || typeof cs.modes !== 'object') cs.modes = {};
      for (const dk of ALL_MODES) {
        const sm = src.modes[dk];
        if (!sm || typeof sm !== 'object') continue;
        if (!cs.modes[dk] || typeof cs.modes[dk] !== 'object') {
          cs.modes[dk] = { runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 };
        }
        const dm = cs.modes[dk];
        for (const mk of ['runs', 'totalScore', 'totalFlaps']) {
          const v = clampInt(sm[mk]);
          if (v > (Number(dm[mk]) || 0)) { dm[mk] = v; changed = true; }
        }
        if (sm.lastScore !== undefined && Number.isFinite(Number(sm.lastScore))) {
          const lms = clampInt(sm.lastScore, 10000);
          if (dm.lastScore !== lms) { dm.lastScore = lms; changed = true; }
        }
      }
    }
  }

  if (payload.trollQuests && typeof payload.trollQuests === 'object') {
    const src = payload.trollQuests;
    if (!user.trollQuests || typeof user.trollQuests !== 'object') {
      user.trollQuests = {
        unlockedIds: {},
        scoreDeaths: {},
        recentScores: [],
        recentModes: [],
        zeroFlapDeaths: 0,
        chokeMilestones: 0,
        bestFlapsUnder5: 0,
        bestFlapsUnder8: 0,
        bestFlapsSingleRun: 0,
        totalBonks: 0
      };
      changed = true;
    }
    const tq = user.trollQuests;
    if (!tq.unlockedIds || typeof tq.unlockedIds !== 'object') tq.unlockedIds = {};
    if (!tq.scoreDeaths || typeof tq.scoreDeaths !== 'object') tq.scoreDeaths = {};

    if (src.unlockedIds && typeof src.unlockedIds === 'object') {
      for (const [qid, val] of Object.entries(src.unlockedIds)) {
        if (val && VALID_QUEST_IDS.has(qid) && !tq.unlockedIds[qid]) {
          tq.unlockedIds[qid] = true;
          changed = true;
        }
      }
    }

    if (src.scoreDeaths && typeof src.scoreDeaths === 'object') {
      const entries = Object.entries(src.scoreDeaths).slice(0, 400);
      for (const [scoreKey, cnt] of entries) {
        const sInt = Math.floor(Number(scoreKey));
        const cInt = Math.max(0, Math.min(100000, Math.floor(Number(cnt) || 0)));
        if (Number.isInteger(sInt) && sInt >= 0 && sInt <= 1000 && cInt > (Number(tq.scoreDeaths[sInt]) || 0)) {
          tq.scoreDeaths[sInt] = cInt;
          changed = true;
        }
      }
    }

    for (const nk of ['zeroFlapDeaths', 'chokeMilestones', 'bestFlapsUnder5', 'bestFlapsUnder8', 'bestFlapsSingleRun', 'totalBonks']) {
      const nVal = Math.max(0, Math.min(1000000, Math.floor(Number(src[nk]) || 0)));
      if (nVal > (Number(tq[nk]) || 0)) {
        tq[nk] = nVal;
        changed = true;
      }
    }

    if (Array.isArray(src.recentScores) && src.recentScores.length > 0) {
      const cleanRS = src.recentScores.slice(-10).map(n => Math.max(0, Math.min(10000, Math.floor(Number(n) || 0))));
      if (JSON.stringify(tq.recentScores || []) !== JSON.stringify(cleanRS)) {
        tq.recentScores = cleanRS;
        changed = true;
      }
    }
    if (Array.isArray(src.recentModes) && src.recentModes.length > 0) {
      const cleanRM = src.recentModes.slice(-10).filter(m => ALL_MODES.includes(m));
      if (cleanRM.length > 0 && JSON.stringify(tq.recentModes || []) !== JSON.stringify(cleanRM)) {
        tq.recentModes = cleanRM;
        changed = true;
      }
    }
  }

  if (changed && shouldSave) {
    saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true, deferred: true });
  }
  return changed;
}

/**
 * Checks whether a skin is naturally unlocked by the user's score records, quests, or default status
 * (independent of `grantedSkins` or currently equipped skin).
 */
function isSkinNaturallyUnlockedForUser(skinId, user) {
  if (!skinId || skinId === 'classic' || skinId === 'classic_pipe') return true;
  if (!user) return false;

  const lockedList = Array.isArray(user.adminLockedSkins) ? user.adminLockedSkins : [];
  if (lockedList.includes(skinId)) return false;

  const item = [...BIRD_SKINS, ...PIPE_SKINS].find(s => s && s.id === skinId);
  if (!item) return false;

  if (item.reqMode === 'leaderboard') {
    const uKey = user.username ? String(user.username).toLowerCase() : '';
    if (!uKey) return false;
    if (item.lbTimeframe === 'all') {
      const liveState = getLiveAllTimeSkinState();
      const set = liveState.byUser.get(uKey);
      return Boolean(set && set.has(skinId));
    }
    return Array.isArray(user.unlockedLeaderboardSkins) && user.unlockedLeaderboardSkins.includes(skinId);
  }

  if (item.reqScore <= 0) return true;

  const rec = user.records || {};
  const easyBest = Number(rec.easy) || 0;
  const medBest = Number(rec.medium) || 0;
  const hardBest = Number(rec.hard) || 0;
  const extremeBest = Number(rec.extreme) || 0;
  const anyBest = Math.max(easyBest, medBest, hardBest, extremeBest, Number(user.allTimeBest) || 0);

  if (item.altScore && anyBest >= item.altScore) return true;
  if (item.reqMode === 'any') return anyBest >= item.reqScore;
  if (item.reqMode === 'easy') return easyBest >= item.reqScore;
  if (item.reqMode === 'medium') return medBest >= item.reqScore;
  if (item.reqMode === 'hard') return hardBest >= item.reqScore;
  if (item.reqMode === 'extreme') return extremeBest >= item.reqScore;

  const tq = user.trollQuests || {};
  const tqUnlocked = (tq.unlockedIds && typeof tq.unlockedIds === 'object') ? tq.unlockedIds : {};
  const sd = (tq.scoreDeaths && typeof tq.scoreDeaths === 'object') ? tq.scoreDeaths : {};
  const careerPipes = Number(user.careerStats && user.careerStats.totalScore) || 0;
  const bestFlapsUnder8 = Number(tq.bestFlapsUnder8) || 0;

  if (item.reqMode === 'pokemon' && item.pokeQuestId) {
    const qid = item.pokeQuestId;
    if (tqUnlocked[qid]) return true;
    const checkPoke = (mReq, eReq, hReq) => (medBest >= mReq || easyBest >= eReq || hardBest >= hReq);
    switch (qid) {
      case 'poke_pikachu': return checkPoke(50, 95, 32);
      case 'poke_charmander':
      case 'poke_eevee': return checkPoke(48, 90, 30);
      case 'poke_squirtle': return checkPoke(45, 85, 28);
      case 'poke_bulbasaur': return checkPoke(42, 80, 26);
      case 'poke_pipe_pokeball': return checkPoke(40, 75, 25);
      case 'poke_mew': return checkPoke(65, 125, 42);
      case 'poke_masterball': return checkPoke(70, 135, 46);
      case 'poke_charizard': return checkPoke(60, 115, 38);
      case 'poke_gengar': return checkPoke(55, 105, 35);
      case 'poke_lucario': return checkPoke(58, 110, 36);
      case 'poke_greninja': return checkPoke(56, 108, 35);
      case 'poke_mewtwo': return checkPoke(72, 140, 48);
      case 'poke_rayquaza': return checkPoke(80, 155, 55);
      case 'poke_snorlax': return careerPipes >= 500 || checkPoke(52, 100, 34);
      case 'poke_bidoof': return (Number(sd[15]) || 0) >= 4 || checkPoke(45, 85, 28);
      case 'poke_jigglypuff': return (Number(sd[39]) || 0) >= 2 || checkPoke(44, 85, 28);
      case 'poke_magikarp': return bestFlapsUnder8 >= 50 || checkPoke(46, 88, 29);
      case 'poke_meowth': return careerPipes >= 350 || checkPoke(50, 95, 32);
      default:
        if (item.reqScore) return checkPoke(item.reqScore, Math.round(item.reqScore * 1.9), Math.round(item.reqScore * 0.65));
        return checkPoke(50, 95, 32);
    }
  }

  if (item.reqMode === 'meme') {
    return true;
  }

  return false;
}

const PIRATE_TOKEN_ODDS_BY_DIFFICULTY = {
  easy: 35000,
  medium: 30000,
  hard: 25000,
  extreme: 20000
};
const PIRATE_TOKEN_ODDS_DENOM = PIRATE_TOKEN_ODDS_BY_DIFFICULTY.easy;
const PIRATE_TOKEN_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 full days

function getBasePirateTokenOddsDenom(difficulty) {
  const key = String(difficulty || '').trim().toLowerCase();
  return PIRATE_TOKEN_ODDS_BY_DIFFICULTY[key] || PIRATE_TOKEN_ODDS_DENOM;
}

/**
 * Returns the live/scheduled Treasure Hour event state stored in `db.adminSettings.treasureHour`.
 * When `active` is true (startAt <= now < endAt), Pirate Shop Token drop chances are multiplied
 * by `multiplier` (i.e., base denominator divided by `multiplier`, minimum 1).
 */
function getTreasureHourState(now = Date.now()) {
  const cfg = (db && db.adminSettings && db.adminSettings.treasureHour && typeof db.adminSettings.treasureHour === 'object')
    ? db.adminSettings.treasureHour
    : null;
  const baseOdds = { ...PIRATE_TOKEN_ODDS_BY_DIFFICULTY };
  if (!cfg || !cfg.enabled) {
    return {
      configured: false,
      active: false,
      scheduled: false,
      multiplier: 1,
      configuredMultiplier: 1,
      startAt: 0,
      endAt: 0,
      startLabel: '',
      endLabel: '',
      remainingMs: 0,
      effectiveOdds: baseOdds
    };
  }
  const startAt = Number(cfg.startAt) || 0;
  const endAt = Number(cfg.endAt) || 0;
  const rawMult = Number(cfg.multiplier) || 1;
  const configuredMultiplier = Math.max(1, Math.min(1000, Math.round(rawMult * 100) / 100));
  if (endAt <= startAt || now >= endAt) {
    return {
      configured: false,
      active: false,
      scheduled: false,
      multiplier: 1,
      configuredMultiplier: 1,
      startAt: 0,
      endAt: 0,
      startLabel: '',
      endLabel: '',
      remainingMs: 0,
      effectiveOdds: baseOdds
    };
  }
  const active = now >= startAt && now < endAt;
  const scheduled = now < startAt;
  const effectiveMultiplier = active ? configuredMultiplier : 1;
  const calcOdds = (mult) => ({
    easy: Math.max(1, Math.round(PIRATE_TOKEN_ODDS_BY_DIFFICULTY.easy / mult)),
    medium: Math.max(1, Math.round(PIRATE_TOKEN_ODDS_BY_DIFFICULTY.medium / mult)),
    hard: Math.max(1, Math.round(PIRATE_TOKEN_ODDS_BY_DIFFICULTY.hard / mult)),
    extreme: Math.max(1, Math.round(PIRATE_TOKEN_ODDS_BY_DIFFICULTY.extreme / mult))
  });
  return {
    id: cfg.id || '',
    configured: true,
    active,
    scheduled,
    multiplier: effectiveMultiplier,
    configuredMultiplier,
    startAt,
    endAt,
    startLabel: String(cfg.startLabel || ''),
    endLabel: String(cfg.endLabel || ''),
    createdBy: String(cfg.createdBy || 'MeDonut'),
    remainingMs: active ? Math.max(0, endAt - now) : Math.max(0, startAt - now),
    effectiveOdds: calcOdds(effectiveMultiplier),
    eventOdds: calcOdds(configuredMultiplier)
  };
}

function getPirateTokenOddsDenom(difficulty, now = Date.now()) {
  const base = getBasePirateTokenOddsDenom(difficulty);
  const th = getTreasureHourState(now);
  if (th && th.active && th.multiplier > 1) {
    return Math.max(1, Math.round(base / th.multiplier));
  }
  return base;
}

function setTreasureHourAdmin(author, { startAt, endAt, startLabel, endLabel, multiplier } = {}) {
  const now = Date.now();
  const sAt = Math.floor(Number(startAt) || 0);
  const eAt = Math.floor(Number(endAt) || 0);
  const mult = Math.round((Number(multiplier) || 0) * 100) / 100;

  if (!Number.isFinite(sAt) || !Number.isFinite(eAt) || sAt <= 0 || eAt <= 0) {
    throw new Error('Please choose valid Start and End times.');
  }
  if (eAt <= sAt) {
    throw new Error('End time must be after Start time.');
  }
  if (eAt <= now) {
    throw new Error('End time must be in the future.');
  }
  if ((eAt - sAt) > 24 * 60 * 60 * 1000) {
    throw new Error('Treasure Hour cannot exceed 24 hours.');
  }
  if (!Number.isFinite(mult) || mult < 1.1 || mult > 1000) {
    throw new Error('Multiplier must be between 1.1x and 1,000x.');
  }

  const fmtFallbackTime = (ms) => {
    try {
      const d = new Date(ms);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    } catch (_) {
      return '';
    }
  };
  const cleanStartLabel = String(startLabel || fmtFallbackTime(sAt)).trim().slice(0, 16);
  const cleanEndLabel = String(endLabel || fmtFallbackTime(eAt)).trim().slice(0, 16);
  const cleanAuthor = String(author || 'MeDonut').trim().slice(0, 32) || 'MeDonut';

  if (!db.adminSettings || typeof db.adminSettings !== 'object') {
    db.adminSettings = {};
  }
  db.adminSettings.treasureHour = {
    id: 'th_' + now + '_' + crypto.randomBytes(4).toString('hex'),
    enabled: true,
    startAt: sAt,
    endAt: eAt,
    startLabel: cleanStartLabel,
    endLabel: cleanEndLabel,
    multiplier: mult,
    createdBy: cleanAuthor,
    createdAt: now
  };

  const state = getTreasureHourState(now);
  const multStr = Number.isInteger(mult) ? `${mult}x` : `${mult}x`;
  const statusVerb = state.active ? 'IS LIVE NOW' : 'SCHEDULED';
  const msgText = `🏴‍☠️ TREASURE HOUR ${statusVerb}! ${multStr} Pirate Shop Token chance (${cleanStartLabel} – ${cleanEndLabel})!`;

  logDatabaseEvent('TREASURE_HOUR_SET', cleanAuthor, msgText, {
    startAt: sAt,
    endAt: eAt,
    startLabel: cleanStartLabel,
    endLabel: cleanEndLabel,
    multiplier: mult
  });

  try {
    createGlobalAnnouncementAdmin(cleanAuthor, msgText, {
      type: 'treasure_hour',
      title: `🏴‍☠️ TREASURE HOUR (${multStr} PIRATE TOKEN!)`,
      skipChatMirror: true
    });
  } catch (_) {}

  try {
    addChatMessage({
      type: 'system',
      subtype: 'top1',
      tagLabel: `🏴‍☠️ TREASURE HOUR • ${multStr}`,
      leaderboardType: 'pirate',
      username: 'Pirate Captain',
      avatar: '🏴‍☠️',
      text: `${msgText} Easy 1/${state.eventOdds.easy.toLocaleString('en-US')} • Med 1/${state.eventOdds.medium.toLocaleString('en-US')} • Hard 1/${state.eventOdds.hard.toLocaleString('en-US')} • Extreme 1/${state.eventOdds.extreme.toLocaleString('en-US')}!`
    });
  } catch (_) {}

  saveDatabase(false, { urgent: true, skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true });
  return state;
}

function clearTreasureHourAdmin(author) {
  const cleanAuthor = String(author || 'MeDonut').trim().slice(0, 32) || 'MeDonut';
  if (!db.adminSettings || typeof db.adminSettings !== 'object') {
    db.adminSettings = {};
  }
  const hadEvent = Boolean(db.adminSettings.treasureHour && db.adminSettings.treasureHour.enabled);
  db.adminSettings.treasureHour = null;
  if (hadEvent) {
    logDatabaseEvent('TREASURE_HOUR_CLEARED', cleanAuthor, `🏴‍☠️ ${cleanAuthor} ended Treasure Hour early.`);
    try {
      addChatMessage({
        type: 'system',
        subtype: 'top1',
        tagLabel: '🏴‍☠️ TREASURE HOUR ENDED',
        leaderboardType: 'pirate',
        username: 'Pirate Captain',
        avatar: '🏴‍☠️',
        text: `🏴‍☠️ Treasure Hour has ended. Pirate Shop Token odds are back to base rates!`
      });
    } catch (_) {}
    saveDatabase(false, { urgent: true, skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true });
  }
  return getTreasureHourState();
}

function hasActivePirateToken(user, now = Date.now()) {
  if (!user) return false;
  return (Number(user.pirateTokenExpiresAt) || 0) > now;
}

function isSkinPermanentlyUnlockedForUser(skinId, user) {
  if (!skinId || skinId === 'classic' || skinId === 'classic_pipe' || skinId === 'bg_classic') return true;
  if (!user) return false;
  const lockedList = Array.isArray(user.adminLockedSkins) ? user.adminLockedSkins : [];
  if (lockedList.includes(skinId)) return false;
  const grantedList = Array.isArray(user.grantedSkins) ? user.grantedSkins : [];
  if (grantedList.includes(skinId)) return true;
  if (Array.isArray(user.unlockedBackgrounds) && user.unlockedBackgrounds.includes(skinId)) return true;
  if (BACKGROUND_SKIN_IDS.has(skinId)) return false;
  return isSkinNaturallyUnlockedForUser(skinId, user);
}

/**
 * Once a player's 7-day Pirate Shop Token expires, cleanly revert any equipped
 * skin/pipe/background that they do not permanently/naturally own.
 */
function reconcileExpiredPirateTokenSkins(user, now = Date.now()) {
  if (!user) return false;
  const exp = Number(user.pirateTokenExpiresAt) || 0;
  if (exp <= 0 || now < exp) return false;
  if ((Number(user.pirateTokenReconciledAt) || 0) >= exp) return false;

  let changed = false;
  if (user.selectedSkin && user.selectedSkin !== 'classic' && !isSkinPermanentlyUnlockedForUser(user.selectedSkin, user)) {
    user.selectedSkin = 'classic';
    changed = true;
  }
  if (user.selectedPipeSkin && user.selectedPipeSkin !== 'classic_pipe' && !isSkinPermanentlyUnlockedForUser(user.selectedPipeSkin, user)) {
    user.selectedPipeSkin = 'classic_pipe';
    changed = true;
  }
  if (user.selectedBackground && user.selectedBackground !== 'bg_classic' && !isSkinPermanentlyUnlockedForUser(user.selectedBackground, user)) {
    user.selectedBackground = 'bg_classic';
    changed = true;
  }
  user.pirateTokenReconciledAt = exp;
  if (changed) {
    user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;
    saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true });
  }
  return changed;
}

function grantPirateShopToken(user, options = {}) {
  if (!user) return null;
  const now = typeof options.now === 'number' ? options.now : Date.now();
  const rawDiff = typeof options.difficulty === 'string' ? options.difficulty.trim().toLowerCase() : '';
  const diffKey = Object.prototype.hasOwnProperty.call(PIRATE_TOKEN_ODDS_BY_DIFFICULTY, rawDiff) ? rawDiff : '';
  const oddsDenom = Math.max(1, Math.floor(Number(options.oddsDenom) || getPirateTokenOddsDenom(diffKey)));
  const diffLabel = diffKey ? (diffKey.charAt(0).toUpperCase() + diffKey.slice(1)) : '';
  const base = Math.max(now, Number(user.pirateTokenExpiresAt) || 0);
  user.pirateTokenExpiresAt = base + PIRATE_TOKEN_DURATION_MS;
  user.pirateTokenCount = (Number(user.pirateTokenCount) || 0) + 1;
  user.pirateTokenLastWonAt = now;
  user.pirateTokenLastDifficulty = diffKey || null;
  user.pirateTokenLastOddsDenom = oddsDenom;
  user.pirateTokenPendingAnimation = true;
  user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;

  const pipeSuffix = options.pipeNumber ? ` on pipe #${options.pipeNumber}` : '';
  const diffSuffix = diffLabel ? ` in ${diffLabel}` : '';
  const thMult = Number(options.treasureHourMultiplier) || 1;
  const thSuffix = thMult > 1 ? ` during ${thMult}x Treasure Hour` : '';
  const oddsStr = oddsDenom.toLocaleString('en-US');
  const sourceTag = options.source === 'admin'
    ? ' (Admin Grant)'
    : ` (1/${oddsStr}${diffSuffix}${thSuffix} drop${pipeSuffix})`;
  logDatabaseEvent(
    'PIRATE_SHOP_TOKEN_WON',
    user.username,
    `🏴‍☠️ JACKPOT! ${user.username} got the PIRATE SHOP TOKEN${sourceTag} — EVERY SKIN unlocked for 7 days!`,
    {
      pirateTokenExpiresAt: user.pirateTokenExpiresAt,
      pirateTokenCount: user.pirateTokenCount,
      pipeNumber: options.pipeNumber || 0,
      difficulty: diffKey || null,
      oddsDenom,
      treasureHourMultiplier: thMult
    }
  );
  if (!options.silentChat) {
    try {
      addChatMessage({
        type: 'system',
        subtype: 'top1',
        tagLabel: `🏴‍☠️ 1/${oddsStr} PIRATE SHOP TOKEN`,
        leaderboardType: 'pirate',
        username: 'Pirate Captain',
        avatar: '🏴‍☠️',
        text: `🏴‍☠️ JACKPOT!! ${user.username} discovered the 1-in-${oddsStr} PIRATE SHOP TOKEN${diffSuffix}${thSuffix}${pipeSuffix} and unlocked EVERY SKIN for 7 DAYS!`
      });
    } catch (_) {}
  }
  saveDatabase(false, { urgent: true, skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true });
  return {
    won: true,
    pipeNumber: options.pipeNumber || 0,
    difficulty: diffKey || null,
    oddsDenom,
    treasureHourMultiplier: thMult,
    pirateTokenExpiresAt: user.pirateTokenExpiresAt,
    pirateTokenCount: user.pirateTokenCount
  };
}

/**
 * Server-authoritative per-pipe roll for the Fortnite-style Pirate Shop Token.
 * Base drop odds per pipe scale by difficulty:
 *   - Easy:    1 / 35,000
 *   - Medium:  1 / 30,000
 *   - Hard:    1 / 25,000
 *   - Extreme: 1 / 20,000
 * Multiplied automatically during an active Treasure Hour window.
 * Rolls independently once for every verified pipe passed in a completed run.
 */
function rollPirateShopTokenForPipes(user, pipesPassed, options = {}) {
  const now = typeof options.now === 'number' ? options.now : Date.now();
  const cleanPipes = Math.max(0, Math.min(5000, Math.floor(Number(pipesPassed) || 0)));
  const rawDiff = typeof options.difficulty === 'string' ? options.difficulty.trim().toLowerCase() : '';
  const diffKey = Object.prototype.hasOwnProperty.call(PIRATE_TOKEN_ODDS_BY_DIFFICULTY, rawDiff) ? rawDiff : '';
  const thState = getTreasureHourState(now);
  const thMult = (thState && thState.active && thState.multiplier > 1) ? thState.multiplier : 1;
  const oddsDenom = Math.max(1, Math.floor(Number(options.oddsDenom) || getPirateTokenOddsDenom(diffKey, now)));
  if (!user || cleanPipes <= 0) {
    return {
      won: false,
      pipeNumber: 0,
      difficulty: diffKey || null,
      oddsDenom,
      treasureHourMultiplier: thMult,
      pirateTokenExpiresAt: Number(user && user.pirateTokenExpiresAt) || 0,
      pirateTokenCount: Number(user && user.pirateTokenCount) || 0
    };
  }
  const rollFn = typeof options.rollFn === 'function'
    ? options.rollFn
    : (denom) => crypto.randomInt(denom);
  for (let i = 1; i <= cleanPipes; i++) {
    if (rollFn(oddsDenom) === 0) {
      return grantPirateShopToken(user, {
        ...options,
        now,
        pipeNumber: i,
        difficulty: diffKey || options.difficulty,
        oddsDenom,
        treasureHourMultiplier: thMult
      });
    }
  }
  return {
    won: false,
    pipeNumber: 0,
    difficulty: diffKey || null,
    oddsDenom,
    treasureHourMultiplier: thMult,
    pirateTokenExpiresAt: Number(user.pirateTokenExpiresAt) || 0,
    pirateTokenCount: Number(user.pirateTokenCount) || 0
  };
}

/**
 * Validates whether a specific bird or pipe skin is unlocked for a user based on their current records,
 * active 7-day Pirate Shop Token, admin-granted status, or admin-locked status.
 */
function isSkinUnlockedForUser(skinId, user) {
  if (!skinId || skinId === 'classic' || skinId === 'classic_pipe' || skinId === 'bg_classic') return true;
  if (!user) return false;

  reconcileExpiredPirateTokenSkins(user);

  // 1. Admin-locked skins are strictly locked
  const lockedList = Array.isArray(user.adminLockedSkins) ? user.adminLockedSkins : [];
  if (lockedList.includes(skinId)) return false;

  // 1.5. Active 7-day Pirate Shop Token unlocks EVERY bird, pipe & background skin!
  if (hasActivePirateToken(user)) return true;

  // 2. Admin-granted skins are always unlocked
  const grantedList = Array.isArray(user.grantedSkins) ? user.grantedSkins : [];
  if (grantedList.includes(skinId)) return true;

  // 2.5. Any case-unlocked background or currently equipped non-leaderboard skin is unlocked
  if (Array.isArray(user.unlockedBackgrounds) && user.unlockedBackgrounds.includes(skinId)) return true;
  if (!LEADERBOARD_SKIN_MAP.has(skinId) && (user.selectedSkin === skinId || user.selectedPipeSkin === skinId || user.selectedBackground === skinId)) return true;

  if (BACKGROUND_SKIN_IDS.has(skinId)) {
    return false;
  }

  return isSkinNaturallyUnlockedForUser(skinId, user);
}

/**
 * Automatically maintains at most `maxBackups` (default 1) latest backup snapshot in `data/backups/`.
 * Any older backups are safely removed to prevent storage accumulation.
 */
function pruneBackups(maxBackups = DB_RETENTION_LIMITS.maxBackups) {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) return;
    const backupFiles = fs.readdirSync(BACKUPS_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        const full = path.join(BACKUPS_DIR, f);
        return { file: f, full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime); // Newest first

    if (backupFiles.length > maxBackups) {
      const toDelete = backupFiles.slice(maxBackups);
      for (const item of toDelete) {
        try {
          fs.unlinkSync(item.full);
          console.log(`🧹 Pruned old backup (kept ${maxBackups} latest): ${item.file}`);
        } catch (_) {}
      }
    }
  } catch (err) {
    console.error('Backup pruning error:', err.message);
  }
}

// Cached Intl formatters for extreme speed (avoids re-instantiating C++ objects)
const danishWindowFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Copenhagen',
  weekday: 'short',
  hour: 'numeric',
  minute: 'numeric',
  hour12: false
});

const danishTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Copenhagen',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
});

const danishDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Copenhagen',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

const readableTimestampCache = new Map();
const danishWindowCache = new Map();
const danishTimeCache = new Map();

function formatReadableTimestamp(ms) {
  if (!ms || ms <= 0) return 'Never';
  const secKey = Math.floor(ms / 1000);
  if (readableTimestampCache.has(secKey)) {
    return readableTimestampCache.get(secKey);
  }
  let formatted;
  try {
    const parts = danishDateTimeFormatter.formatToParts(new Date(ms));
    let year = '0000', month = '00', day = '00', hour = '00', minute = '00', second = '00';
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === 'year') year = p.value;
      else if (p.type === 'month') month = p.value;
      else if (p.type === 'day') day = p.value;
      else if (p.type === 'hour') hour = p.value;
      else if (p.type === 'minute') minute = p.value;
      else if (p.type === 'second') second = p.value;
    }
    formatted = `${year}-${month}-${day} ${hour}:${minute}:${second}`;
  } catch (_) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    formatted = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  if (readableTimestampCache.size < 12000) {
    readableTimestampCache.set(secKey, formatted);
  }
  return formatted;
}

/**
 * Checks whether a given timestamp falls within the allowed Danish competition hours:
 * - Automatically hidden on SATURDAY & SUNDAY (the whole weekend, regardless of time).
 * - Monday through Friday: 07:50 to 14:10 Danish Time (Europe/Copenhagen).
 */
function isWithinDanishWindow(timestampMs = Date.now()) {
  if (!timestampMs || timestampMs <= 0) return true;
  const minKey = Math.floor(timestampMs / 60000);
  if (danishWindowCache.has(minKey)) {
    return danishWindowCache.get(minKey);
  }
  let allowed = true;
  try {
    const parts = danishWindowFormatter.formatToParts(new Date(timestampMs));
    let weekday = '';
    let hour = 0;
    let minute = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === 'weekday') weekday = p.value;
      else if (p.type === 'hour') hour = parseInt(p.value, 10) % 24;
      else if (p.type === 'minute') minute = parseInt(p.value, 10);
    }
    if (weekday === 'Sat' || weekday === 'Sun') {
      allowed = false;
    } else {
      const totalMinutes = hour * 60 + minute;
      allowed = totalMinutes >= 470 && totalMinutes <= 850;
    }
  } catch (_) {
    allowed = true;
  }
  if (danishWindowCache.size < 12000) {
    danishWindowCache.set(minKey, allowed);
  }
  return allowed;
}

function formatDanishTime(timestampMs = Date.now()) {
  if (!timestampMs || timestampMs <= 0) return '';
  const minKey = Math.floor(timestampMs / 60000);
  if (danishTimeCache.has(minKey)) {
    return danishTimeCache.get(minKey);
  }
  let res = '';
  try {
    res = danishTimeFormatter.format(new Date(timestampMs));
  } catch (_) {
    res = '';
  }
  if (danishTimeCache.size < 12000) {
    danishTimeCache.set(minKey, res);
  }
  return res;
}

// --------------------------------------------------------------------------
// DANISH TIMEZONE (Europe/Copenhagen) LEADERBOARD RESET CALCULATIONS
// --------------------------------------------------------------------------
const danishFullDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Copenhagen',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
  weekday: 'short',
  hour12: false
});

function getCopenhagenOffsetMs(utcMs) {
  const date = new Date(utcMs);
  const parts = danishFullDateFormatter.formatToParts(date);
  const res = {};
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type !== 'literal') res[p.type] = p.value;
  }
  const copenhagenAsUtc = Date.UTC(
    parseInt(res.year, 10),
    parseInt(res.month, 10) - 1,
    parseInt(res.day, 10),
    parseInt(res.hour, 10) % 24,
    parseInt(res.minute, 10),
    parseInt(res.second, 10)
  );
  return copenhagenAsUtc - utcMs;
}

function danishTimeToUtcMs(year, month, day, hour = 7, minute = 0, second = 0) {
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset1 = getCopenhagenOffsetMs(guessUtc);
  const candidateUtc = guessUtc - offset1;
  const offset2 = getCopenhagenOffsetMs(candidateUtc);
  return guessUtc - offset2;
}

function getDanishDateParts(timestamp = Date.now()) {
  try {
    const parts = danishFullDateFormatter.formatToParts(new Date(timestamp));
    const res = {};
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type !== 'literal') res[p.type] = p.value;
    }
    return {
      year: parseInt(res.year, 10),
      month: parseInt(res.month, 10),
      day: parseInt(res.day, 10),
      hour: parseInt(res.hour, 10) % 24,
      minute: parseInt(res.minute, 10),
      second: parseInt(res.second, 10),
      weekday: res.weekday || 'Mon'
    };
  } catch (_) {
    const d = new Date(timestamp);
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      weekday: dayNames[d.getUTCDay()]
    };
  }
}

const WEEKDAY_INDEX = { 'Mon': 0, 'Tue': 1, 'Wed': 2, 'Thu': 3, 'Fri': 4, 'Sat': 5, 'Sun': 6 };

/**
 * Returns exact start and next reset timestamps in milliseconds UTC for:
 * - Daily: resets every day at 07:00:00 Danish Time (Europe/Copenhagen)
 * - Weekly: resets every Monday at 07:00:00 Danish Time (Europe/Copenhagen)
 */
function getLeaderboardResetBoundaries(nowMs = Date.now()) {
  const parts = getDanishDateParts(nowMs);
  const today7amMs = danishTimeToUtcMs(parts.year, parts.month, parts.day, 7, 0, 0);

  let currentDailyResetMs;
  let nextDailyResetMs;

  if (nowMs >= today7amMs) {
    currentDailyResetMs = today7amMs;
    const tomorrowParts = getDanishDateParts(today7amMs + 28 * 3600 * 1000);
    nextDailyResetMs = danishTimeToUtcMs(tomorrowParts.year, tomorrowParts.month, tomorrowParts.day, 7, 0, 0);
  } else {
    const yesterdayParts = getDanishDateParts(today7amMs - 12 * 3600 * 1000);
    currentDailyResetMs = danishTimeToUtcMs(yesterdayParts.year, yesterdayParts.month, yesterdayParts.day, 7, 0, 0);
    nextDailyResetMs = today7amMs;
  }

  const dayOfWeek = WEEKDAY_INDEX[parts.weekday] ?? 0;
  let currentWeeklyResetMs;
  let nextWeeklyResetMs;

  if (dayOfWeek === 0 && nowMs < today7amMs) {
    nextWeeklyResetMs = today7amMs;
    const prevMonParts = getDanishDateParts(today7amMs - 7 * 24 * 3600 * 1000 + 4 * 3600 * 1000);
    currentWeeklyResetMs = danishTimeToUtcMs(prevMonParts.year, prevMonParts.month, prevMonParts.day, 7, 0, 0);
  } else {
    const daysSinceMon = dayOfWeek;
    const thisMonApprox = today7amMs - daysSinceMon * 24 * 3600 * 1000;
    const thisMonParts = getDanishDateParts(thisMonApprox + 4 * 3600 * 1000);
    currentWeeklyResetMs = danishTimeToUtcMs(thisMonParts.year, thisMonParts.month, thisMonParts.day, 7, 0, 0);

    const daysUntilNextMon = 7 - daysSinceMon;
    const nextMonApprox = today7amMs + daysUntilNextMon * 24 * 3600 * 1000;
    const nextMonParts = getDanishDateParts(nextMonApprox + 4 * 3600 * 1000);
    nextWeeklyResetMs = danishTimeToUtcMs(nextMonParts.year, nextMonParts.month, nextMonParts.day, 7, 0, 0);
  }

  return {
    serverTime: nowMs,
    daily: {
      currentResetMs: currentDailyResetMs,
      nextResetMs: nextDailyResetMs,
      remainingMs: Math.max(0, nextDailyResetMs - nowMs)
    },
    weekly: {
      currentResetMs: currentWeeklyResetMs,
      nextResetMs: nextWeeklyResetMs,
      remainingMs: Math.max(0, nextWeeklyResetMs - nowMs)
    }
  };
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
}

let isInternalWrite = false;
let lastInternalSavedMtime = 0;
let lastInternalWriteAt = 0;
let cachedLeaderboards = new Map();
let cachedAllLeaderboards = new Map();
let cachedLiveAllTimeSkinState = null;
let cachedDuelRankedLb = null;
let cachedDuel2v2RankedLb = null;
let cachedDuelHighScoreLb = new Map();
let cachedLbDayKey = 0;
let cachedLbWeekKey = 0;

function invalidateLeaderboardCaches() {
  cachedLeaderboards.clear();
  cachedAllLeaderboards.clear();
  cachedLiveAllTimeSkinState = null;
  cachedDuelRankedLb = null;
  cachedDuel2v2RankedLb = null;
  cachedDuelHighScoreLb.clear();
  cachedLbDayKey = 0;
  cachedLbWeekKey = 0;
}

function getLeaderboardRewardSkinIds(mode, timeframe, rank) {
  if (!mode || !timeframe || rank < 1 || rank > 3) return [];
  // Finishing 1st unlocks all 3 placement skins for that mode + timeframe!
  if (rank === 1) {
    return [1, 2, 3]
      .map(r => `lb_${mode}_${timeframe}_${r}`)
      .filter(id => LEADERBOARD_SKIN_MAP.has(id));
  }
  const singleId = `lb_${mode}_${timeframe}_${rank}`;
  return LEADERBOARD_SKIN_MAP.has(singleId) ? [singleId] : [];
}

function getTop3UniquePlayersForWindow(diffKey, minCreatedAt = 0, maxCreatedAt = Infinity) {
  const runsList = (db.runs && Array.isArray(db.runs[diffKey])) ? db.runs[diffKey] : [];
  const bestByPlayer = new Map();
  for (let i = 0; i < runsList.length; i++) {
    const entry = runsList[i];
    if (!entry || typeof entry.score !== 'number' || entry.score <= 0 || entry.hidden) continue;
    const rawUsername = entry.username ? String(entry.username).trim() : '';
    if (!rawUsername) continue;
    const uKey = rawUsername.toLowerCase();
    const usr = db.users && db.users[uKey];
    if (!usr || usr.banned || usr.overAccountLimit) continue;
    const ts = Number(entry.createdAt) || 0;
    if (minCreatedAt > 0 && ts < minCreatedAt) continue;
    if (maxCreatedAt < Infinity && ts >= maxCreatedAt) continue;
    if (!entry.adminOverride) {
      if (entry.isWithinDanishWindow === undefined) {
        entry.isWithinDanishWindow = isWithinDanishWindow(ts);
      }
      if (!entry.isWithinDanishWindow) continue;
    }
    const prev = bestByPlayer.get(uKey);
    if (!prev || entry.score > prev.score || (entry.score === prev.score && ts < prev.createdAt)) {
      bestByPlayer.set(uKey, {
        usernameKey: uKey,
        username: usr.username || rawUsername,
        score: entry.score,
        createdAt: ts
      });
    }
  }
  const ranked = Array.from(bestByPlayer.values());
  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.createdAt - b.createdAt;
  });
  return ranked.slice(0, 3);
}

function getLiveAllTimeSkinState() {
  if (cachedLiveAllTimeSkinState) {
    return cachedLiveAllTimeSkinState;
  }
  const byUser = new Map();
  const placementsByUser = new Map();
  ALL_MODES.forEach((diffKey) => {
    const top3 = getTop3UniquePlayersForWindow(diffKey, 0, Infinity);
    top3.forEach((row, idx) => {
      const rank = idx + 1;
      const skinIds = getLeaderboardRewardSkinIds(diffKey, 'all', rank);
      let userSet = byUser.get(row.usernameKey);
      if (!userSet) {
        userSet = new Set();
        byUser.set(row.usernameKey, userSet);
      }
      skinIds.forEach(id => userSet.add(id));

      let pObj = placementsByUser.get(row.usernameKey);
      if (!pObj) {
        pObj = {};
        placementsByUser.set(row.usernameKey, pObj);
      }
      pObj[diffKey] = rank;
    });
  });
  cachedLiveAllTimeSkinState = { byUser, placementsByUser };
  return cachedLiveAllTimeSkinState;
}

function getUserActiveAllTimeLbSkins(user) {
  if (!user || !user.username) return [];
  const uKey = String(user.username).toLowerCase();
  const locked = new Set(Array.isArray(user.adminLockedSkins) ? user.adminLockedSkins : []);
  const state = getLiveAllTimeSkinState();
  const set = state.byUser.get(uKey);
  if (!set) return [];
  const out = [];
  for (const id of set) {
    if (!locked.has(id)) out.push(id);
  }
  return out;
}

function getUserAllTimePlacements(user) {
  if (!user || !user.username) return {};
  const uKey = String(user.username).toLowerCase();
  const state = getLiveAllTimeSkinState();
  return state.placementsByUser.get(uKey) ? { ...state.placementsByUser.get(uKey) } : {};
}

function reconcileUsersLostAllTimeSkins() {
  if (!db || !db.users) return 0;
  let changed = 0;
  for (const u of Object.values(db.users)) {
    if (!u || !u.selectedSkin || !LEADERBOARD_SKIN_MAP.has(u.selectedSkin)) continue;
    if (!isSkinUnlockedForUser(u.selectedSkin, u)) {
      const lostSkin = u.selectedSkin;
      u.selectedSkin = 'classic';
      u.cosmeticsVersion = (Number(u.cosmeticsVersion) || 0) + 1;
      changed += 1;
      logDatabaseEvent(
        'LEADERBOARD_SKIN_LOST',
        u.username,
        `📉 ${u.username} lost All-Time Leaderboard skin "${lostSkin}" after losing placement — reverted to Sunny Canary.`,
        { lostSkin }
      );
    }
  }
  return changed;
}

function getNextDailyResetAfter(resetMs) {
  const nextParts = getDanishDateParts(resetMs + 28 * 3600 * 1000);
  return danishTimeToUtcMs(nextParts.year, nextParts.month, nextParts.day, 7, 0, 0);
}

function getNextWeeklyResetAfter(resetMs) {
  const b = getLeaderboardResetBoundaries(resetMs + 7 * 24 * 3600 * 1000 + 6 * 3600 * 1000);
  return b.weekly.currentResetMs;
}

function awardFinishedWindowLeaderboardSkins(tfKey, winStartMs, winEndMs, ledger) {
  let awarded = 0;
  const awardBatch = [];
  ALL_MODES.forEach((diffKey) => {
    const top3 = getTop3UniquePlayersForWindow(diffKey, winStartMs, winEndMs);
    top3.forEach((row, idx) => {
      const rank = idx + 1;
      const usr = db.users && db.users[row.usernameKey];
      if (!usr) return;
      if (!Array.isArray(usr.unlockedLeaderboardSkins)) usr.unlockedLeaderboardSkins = [];
      const rewardIds = getLeaderboardRewardSkinIds(diffKey, tfKey, rank);
      const newlyUnlocked = [];
      for (const skinId of rewardIds) {
        if (!usr.unlockedLeaderboardSkins.includes(skinId)) {
          usr.unlockedLeaderboardSkins.push(skinId);
          newlyUnlocked.push(skinId);
          awarded += 1;
        }
      }
      if (newlyUnlocked.length > 0) {
        usr.cosmeticsVersion = (Number(usr.cosmeticsVersion) || 0) + 1;
        awardBatch.push({
          username: usr.username,
          timeframe: tfKey,
          difficulty: diffKey,
          rank,
          score: row.score,
          skins: newlyUnlocked,
          settledAt: Date.now()
        });
        logDatabaseEvent(
          'LEADERBOARD_SKIN_AWARDED',
          usr.username,
          `🏆 ${usr.username} finished #${rank} in ${tfKey.toUpperCase()} ${diffKey.toUpperCase()} (${row.score} pts) and unlocked: ${newlyUnlocked.join(', ')}`,
          { timeframe: tfKey, difficulty: diffKey, rank, score: row.score, skins: newlyUnlocked }
        );
      }
    });
  });
  if (awardBatch.length > 0) {
    if (!Array.isArray(ledger.awardedHistory)) ledger.awardedHistory = [];
    ledger.awardedHistory = awardBatch.concat(ledger.awardedHistory).slice(0, 200);
  }
  return awarded;
}

function settleCompletedLeaderboardPeriods(nowMs = Date.now(), opts = {}) {
  if (!db || !db.runs || !db.users) return 0;
  const bounds = getLeaderboardResetBoundaries(nowMs);
  const currentDailyResetMs = bounds.daily.currentResetMs;
  const currentWeeklyResetMs = bounds.weekly.currentResetMs;

  if (!db.leaderboardSkinLedger || typeof db.leaderboardSkinLedger !== 'object') {
    db.leaderboardSkinLedger = {
      lastSettledDailyResetMs: currentDailyResetMs,
      lastSettledWeeklyResetMs: currentWeeklyResetMs,
      awardedHistory: []
    };
    return 0;
  }

  const ledger = db.leaderboardSkinLedger;
  if (typeof ledger.lastSettledDailyResetMs !== 'number' || !Number.isFinite(ledger.lastSettledDailyResetMs)) {
    ledger.lastSettledDailyResetMs = currentDailyResetMs;
  }
  if (typeof ledger.lastSettledWeeklyResetMs !== 'number' || !Number.isFinite(ledger.lastSettledWeeklyResetMs)) {
    ledger.lastSettledWeeklyResetMs = currentWeeklyResetMs;
  }

  let totalAwarded = 0;
  let ledgerChanged = false;

  // 1. Settle any finished Daily windows since lastSettledDailyResetMs
  let dCursor = ledger.lastSettledDailyResetMs;
  let dSteps = 0;
  while (dCursor < currentDailyResetMs && dSteps < 35) {
    const dNext = getNextDailyResetAfter(dCursor);
    if (dNext <= dCursor) break;
    totalAwarded += awardFinishedWindowLeaderboardSkins('daily', dCursor, Math.min(dNext, currentDailyResetMs), ledger);
    dCursor = dNext;
    ledgerChanged = true;
    dSteps += 1;
  }
  if (ledger.lastSettledDailyResetMs !== currentDailyResetMs) {
    ledger.lastSettledDailyResetMs = currentDailyResetMs;
    ledgerChanged = true;
  }

  // 2. Settle any finished Weekly windows since lastSettledWeeklyResetMs
  let wCursor = ledger.lastSettledWeeklyResetMs;
  let wSteps = 0;
  while (wCursor < currentWeeklyResetMs && wSteps < 12) {
    const wNext = getNextWeeklyResetAfter(wCursor);
    if (wNext <= wCursor) break;
    totalAwarded += awardFinishedWindowLeaderboardSkins('weekly', wCursor, Math.min(wNext, currentWeeklyResetMs), ledger);
    wCursor = wNext;
    ledgerChanged = true;
    wSteps += 1;
  }
  if (ledger.lastSettledWeeklyResetMs !== currentWeeklyResetMs) {
    ledger.lastSettledWeeklyResetMs = currentWeeklyResetMs;
    ledgerChanged = true;
  }

  if ((totalAwarded > 0 || ledgerChanged) && opts.saveOnAward !== false) {
    saveDatabase(false, {
      skipOverviewSync: totalAwarded === 0,
      keepLeaderboardCache: true,
      runsUnchanged: true,
      deferred: totalAwarded === 0
    });
  }
  return totalAwarded;
}

let db = {
  databaseStatus: {},
  playerRecordsOverview: {},
  activityFeed: [],
  loginHistory: [],
  adminSettings: { defaultMaxAccounts: 5 },
  banRegistry: { groups: {} },
  leaderboardSkinLedger: null,
  globalAnnouncements: [],
  giveaways: [],
  feedbackSubmissions: [],
  users: {},
  runs: { easy: [], medium: [], hard: [], extreme: [] },
  sessions: {},
  chatMessages: []
};

/**
 * Adds a human-readable entry to the top of `db.activityFeed` and updates `databaseStatus.latestEventBanner`
 */
function logDatabaseEvent(type, username, message, details = {}) {
  const now = Date.now();
  const readableTime = formatReadableTimestamp(now);
  if (!Array.isArray(db.activityFeed)) {
    db.activityFeed = [];
  }

  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    timestampMs: now,
    time: readableTime,
    type,
    username: username || 'System',
    message,
    ...details
  };

  db.activityFeed.unshift(entry);
  if (db.activityFeed.length > DB_RETENTION_LIMITS.maxActivityFeed) {
    db.activityFeed.length = DB_RETENTION_LIMITS.maxActivityFeed;
  }

  if (!db.databaseStatus || typeof db.databaseStatus !== 'object') {
    db.databaseStatus = {};
  }
  db.databaseStatus.latestEventBanner = `[${readableTime}] ${message}`;
  db.databaseStatus.lastEventType = type;
  db.databaseStatus.lastEventPlayer = username || 'System';
}

/**
 * Synchronizes a user's runs in `db.runs[diff]` when their Best Score is changed to `newBest`.
 * - If `newBest === 0`: removes any non-hidden runs for that user in `diff` (or marks them hidden if already hidden) so they no longer appear on the leaderboard.
 * - If `newBest > 0`:
 *   1. Any run for this user in `db.runs[diff]` with `score > newBest` is clamped down to `newBest`.
 *   2. If the user's highest visible run in `db.runs[diff]` is `< newBest`, updates their top run to `newBest` (or inserts a new visible run if they have none).
 *   3. Deduplicates multiple identical top-score runs created by clamping.
 */
function syncUserRunsToBestScore(username, diff, newBest, timestampMs = Date.now()) {
  if (!db.runs || !Array.isArray(db.runs[diff])) return;
  const uLower = String(username || '').toLowerCase();
  const cleanBest = Math.max(0, Math.floor(Number(newBest) || 0));

  if (cleanBest === 0) {
    // Remove visible runs for this user in this mode so they are removed from the leaderboard
    db.runs[diff] = db.runs[diff].filter(
      r => !r || !r.username || r.username.toLowerCase() !== uLower || r.hidden === true
    );
    return;
  }

  const userRuns = db.runs[diff].filter(r => r && r.username && r.username.toLowerCase() === uLower);
  if (userRuns.length === 0) {
    db.runs[diff].push({
      id: crypto.randomBytes(8).toString('hex'),
      username,
      score: cleanBest,
      hidden: false,
      createdAt: timestampMs
    });
    return;
  }

  // Clamp any runs that exceed `cleanBest` down to `cleanBest`
  let hasRunWithNewBest = false;
  for (const r of userRuns) {
    if (r.score > cleanBest) {
      r.score = cleanBest;
      r.createdAt = timestampMs;
    }
    if (!r.hidden && r.score === cleanBest) {
      hasRunWithNewBest = true;
    }
  }

  // If no visible run has `cleanBest`, update their highest run to `cleanBest` (and make it visible)
  if (!hasRunWithNewBest) {
    const visibleRuns = userRuns.filter(r => !r.hidden);
    const targetRun = (visibleRuns.length > 0 ? visibleRuns : userRuns).reduce(
      (bestR, curR) => (!bestR || curR.score > bestR.score ? curR : bestR),
      null
    );
    if (targetRun) {
      targetRun.score = cleanBest;
      targetRun.hidden = false;
      targetRun.createdAt = timestampMs;
    } else {
      db.runs[diff].push({
        id: crypto.randomBytes(8).toString('hex'),
        username,
        score: cleanBest,
        hidden: false,
        createdAt: timestampMs
      });
    }
  }
}

/**
 * Recalculates `user.records[diff]` from the user's highest visible (`!r.hidden`) run in `db.runs[diff]`.
 */
function recalculateUserBestFromVisibleRuns(username, diff) {
  const uLower = String(username || '').toLowerCase();
  const user = db.users && db.users[uLower];
  if (!user) return 0;
  if (!user.records) user.records = { easy: 0, medium: 0, hard: 0, extreme: 0 };

  const list = (db.runs && Array.isArray(db.runs[diff])) ? db.runs[diff] : [];
  const highestVisible = list
    .filter(r => r && r.username && r.username.toLowerCase() === uLower && !r.hidden)
    .reduce((max, r) => Math.max(max, Number(r.score) || 0), 0);

  const prevBest = Number(user.records[diff]) || 0;
  user.records[diff] = highestVisible;
  if (highestVisible !== prevBest) {
    user.recordsVersion = (Number(user.recordsVersion) || 0) + 1;
  }
  if (user._lastSyncedRecords) {
    user._lastSyncedRecords[diff] = highestVisible;
  }
  return highestVisible;
}

/**
 * Synchronizes `playerRecordsOverview`, `users`, and `runs` (Top 100 per mode).
 * If someone manually edited `playerRecordsOverview[username].records` or `users[key].records`
 * in `data/db.json`, this applies those edits and ensures the Top 100 leaderboard reflects them!
 */
/**
 * Smart run retention pruner for a single difficulty mode.
 * Drops low/redundant historical runs & expired off-hours hidden runs while guaranteeing:
 *  - 100% of the public All-Time Top 100 leaderboard is preserved
 *  - 100% of active Weekly Top 50 and Daily Top 50 visible runs are preserved
 *  - Every player's Personal Best (#1) and top 3 visible runs are preserved
 *  - Admin-overridden hidden runs are preserved
 *  - Total runs per mode stay within DB_RETENTION_LIMITS.maxTotalRunsPerMode (350)
 */
function pruneModeRunsList(rawList, resetBounds = null) {
  const list = Array.isArray(rawList) ? rawList : [];
  const bounds = resetBounds || getLeaderboardResetBoundaries();
  const weeklyResetStartMs = (bounds && bounds.weekly && bounds.weekly.currentResetMs) || 0;
  const dailyResetStartMs = (bounds && bounds.daily && bounds.daily.currentResetMs) || 0;

  const validVisible = [];
  const adminHidden = [];
  const seenIds = new Set();

  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || typeof r.score !== 'number' || r.score <= 0 || !r.username) continue;
    if (r.id) {
      if (seenIds.has(r.id)) continue;
      seenIds.add(r.id);
    }
    if (r.adminOverride) {
      r.hidden = Boolean(r.hidden);
      if (r.hidden) {
        adminHidden.push(r);
        continue;
      }
    } else if (r.hidden === undefined) {
      r.hidden = !isWithinDanishWindow(r.createdAt);
    } else {
      r.hidden = Boolean(r.hidden);
    }
    // Drop non-override off-hours hidden runs — they never appear on any leaderboard or personal best
    if (r.hidden) continue;
    validVisible.push(r);
  }

  // Sort all visible runs by score descending, then earliest achieved first (leaderboard tie-break)
  validVisible.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });

  const mustKeep = new Set();
  const niceToKeep = new Set();

  // 1. Always keep the entire public All-Time Top 100 (excluding banned/over-limit accounts from taking slots)
  let allTimeSlots = 0;
  for (let i = 0; i < validVisible.length && allTimeSlots < DB_RETENTION_LIMITS.maxTopVisibleAllTimePerMode; i++) {
    const r = validVisible[i];
    const usr = db.users && db.users[String(r.username).toLowerCase()];
    mustKeep.add(r);
    if (!usr || (!usr.banned && !usr.overAccountLimit)) {
      allTimeSlots++;
    }
  }

  // 2. Always keep active Weekly Top 50 and Daily Top 50
  if (weeklyResetStartMs > 0) {
    let weeklySlots = 0;
    for (let i = 0; i < validVisible.length && weeklySlots < DB_RETENTION_LIMITS.maxTopVisibleWeeklyPerMode; i++) {
      const r = validVisible[i];
      if ((Number(r.createdAt) || 0) >= weeklyResetStartMs) {
        mustKeep.add(r);
        weeklySlots++;
      }
    }
  }
  if (dailyResetStartMs > 0) {
    let dailySlots = 0;
    for (let i = 0; i < validVisible.length && dailySlots < DB_RETENTION_LIMITS.maxTopVisibleDailyPerMode; i++) {
      const r = validVisible[i];
      if ((Number(r.createdAt) || 0) >= dailyResetStartMs) {
        mustKeep.add(r);
        dailySlots++;
      }
    }
  }

  // 3. Per-player retention: ALWAYS keep every player's #1 PB + top 3 historical + top 3 active Weekly/Daily
  const perPlayerAll = new Map();
  const perPlayerWeekly = new Map();
  const perPlayerDaily = new Map();
  for (let i = 0; i < validVisible.length; i++) {
    const r = validVisible[i];
    const uKey = String(r.username).toLowerCase();
    const cAll = perPlayerAll.get(uKey) || 0;
    if (cAll === 0) {
      // Every player's #1 best run is strictly protected
      mustKeep.add(r);
      perPlayerAll.set(uKey, 1);
    } else if (cAll < DB_RETENTION_LIMITS.maxHistoricalRunsPerPlayer) {
      niceToKeep.add(r);
      perPlayerAll.set(uKey, cAll + 1);
    }
    const createdAt = Number(r.createdAt) || 0;
    if (weeklyResetStartMs > 0 && createdAt >= weeklyResetStartMs) {
      const cW = perPlayerWeekly.get(uKey) || 0;
      if (cW === 0) {
        mustKeep.add(r);
        perPlayerWeekly.set(uKey, 1);
      } else if (cW < DB_RETENTION_LIMITS.maxWeeklyRunsPerPlayer) {
        niceToKeep.add(r);
        perPlayerWeekly.set(uKey, cW + 1);
      }
    }
    if (dailyResetStartMs > 0 && createdAt >= dailyResetStartMs) {
      const cD = perPlayerDaily.get(uKey) || 0;
      if (cD === 0) {
        mustKeep.add(r);
        perPlayerDaily.set(uKey, 1);
      } else if (cD < DB_RETENTION_LIMITS.maxDailyRunsPerPlayer) {
        niceToKeep.add(r);
        perPlayerDaily.set(uKey, cD + 1);
      }
    }
  }

  // 4. Assemble final list respecting hard maxTotalRunsPerMode without ever dropping mustKeep entries
  const finalList = Array.from(mustKeep);
  const remainingBudget = Math.max(0, DB_RETENTION_LIMITS.maxTotalRunsPerMode - finalList.length);
  if (remainingBudget > 0 && niceToKeep.size > 0) {
    const extras = Array.from(niceToKeep).filter(r => !mustKeep.has(r));
    extras.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    for (let i = 0; i < Math.min(remainingBudget, extras.length); i++) {
      finalList.push(extras[i]);
    }
  }
  for (let i = 0; i < Math.min(25, adminHidden.length); i++) {
    finalList.push(adminHidden[i]);
  }

  finalList.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
  return finalList;
}

function syncAndRebuildOverview(fromExternalFileLoad = false, onlyDiff = null) {
  if (!db.users || typeof db.users !== 'object') db.users = {};
  if (!db.runs || typeof db.runs !== 'object') db.runs = { easy: [], medium: [], hard: [], extreme: [] };
  ALL_MODES.forEach(diff => {
    if (!Array.isArray(db.runs[diff])) db.runs[diff] = [];
  });
  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {};
  if (!Array.isArray(db.activityFeed)) db.activityFeed = [];
  const modesToProcess = (!fromExternalFileLoad && onlyDiff && ALL_MODES.includes(onlyDiff))
    ? [onlyDiff]
    : ALL_MODES;

  // 1. If loaded from external file edit, check if the owner edited `playerRecordsOverview` directly
  if (fromExternalFileLoad && db.playerRecordsOverview && typeof db.playerRecordsOverview === 'object') {
    for (const [ovKey, ovData] of Object.entries(db.playerRecordsOverview)) {
      if (!ovData || !ovData.records) continue;
      const uKey = (ovData.username || ovKey).toLowerCase();
      const user = db.users[uKey];
      if (!user) continue;
      if (!user.records) user.records = { easy: 0, medium: 0, hard: 0, extreme: 0 };

      ['easy', 'medium', 'hard', 'extreme'].forEach(diff => {
        const ovScore = Number(ovData.records[diff]);
        const oldUserScore = Number(user._lastSyncedRecords && user._lastSyncedRecords[diff]);
        if (!Number.isNaN(ovScore) && ovScore >= 0 && ovScore !== oldUserScore && ovScore !== Number(user.records[diff])) {
          const prev = Number(user.records[diff]) || 0;
          const cleanVal = Math.max(0, Math.floor(ovScore));
          user.records[diff] = cleanVal;
          user.recordsVersion = (Number(user.recordsVersion) || 0) + 1;
          if (!user.recordTimestamps) user.recordTimestamps = { easy: 0, medium: 0, hard: 0, extreme: 0 };
          user.recordTimestamps[diff] = Date.now();
          user.lastNewBestAt = Date.now();
          user.lastNewBestText = `🏆 Updated ${diff.toUpperCase()} Best: ${cleanVal} pts (was ${prev} pts)`;
          syncUserRunsToBestScore(user.username, diff, cleanVal, Date.now());
          logDatabaseEvent(
            'RECORD_EDITED',
            user.username,
            `✏️ ${user.username}'s ${diff.toUpperCase()} record was updated in db.json: ${prev} -> ${cleanVal} pts`,
            { difficulty: diff, oldScore: prev, newScore: cleanVal }
          );
        }
      });

      if (typeof ovData.selectedSkin === 'string' && ovData.selectedSkin) {
        user.selectedSkin = ovData.selectedSkin;
      }
      if (typeof ovData.selectedPipeSkin === 'string' && ovData.selectedPipeSkin) {
        user.selectedPipeSkin = ovData.selectedPipeSkin;
      }
    }
  }

  // 2. Ensure every user's best records exist in `db.runs` and track synced state
  const sessionList = Object.values(db.sessions || {});
  const sessionsByUserKey = new Map();
  for (let i = 0; i < sessionList.length; i++) {
    const s = sessionList[i];
    if (!s) continue;
    const sk = String(s.usernameKey || s.username || '').toLowerCase();
    if (!sk) continue;
    const createdAt = Number(s.createdAt) || 0;
    const cur = sessionsByUserKey.get(sk);
    if (!cur) {
      sessionsByUserKey.set(sk, { count: 1, maxAt: createdAt });
    } else {
      cur.count++;
      if (createdAt > cur.maxAt) cur.maxAt = createdAt;
    }
  }
  const existingRunKeysByDiff = {};
  modesToProcess.forEach(diff => {
    const set = new Set();
    const list = db.runs[diff];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r && r.username) {
        set.add(`${String(r.username).toLowerCase()}:${Number(r.score) || 0}`);
      }
    }
    existingRunKeysByDiff[diff] = set;
  });

  for (const user of Object.values(db.users)) {
    if (!user || !user.username) continue;
    if (!user.records) user.records = { easy: 0, medium: 0, hard: 0, extreme: 0 };
    if (!user.recordTimestamps) user.recordTimestamps = { easy: 0, medium: 0, hard: 0, extreme: 0 };

    // Backfill historical login count & last login timestamp from indexed sessions + account registration
    const uKeyLower = user.username.toLowerCase();
    const userSessMeta = sessionsByUserKey.get(uKeyLower);
    const maxSessionTime = userSessMeta ? userSessMeta.maxAt : 0;
    const derivedLoginCount = Math.max(userSessMeta ? userSessMeta.count : 0, user.createdAt ? 1 : 0);
    if (typeof user.loginCount !== 'number' || user.loginCount < derivedLoginCount) {
      user.loginCount = derivedLoginCount;
    }
    const derivedLastLogin = Math.max(Number(user.lastLoginAt) || 0, maxSessionTime, Number(user.createdAt) || 0);
    if (derivedLastLogin > 0) {
      user.lastLoginAt = derivedLastLogin;
      user.lastLoginReadable = formatReadableTimestamp(derivedLastLogin);
    }

    // Also check if `user.records` was directly edited in `db.users`
    if (fromExternalFileLoad && user._lastSyncedRecords) {
      ['easy', 'medium', 'hard', 'extreme'].forEach(diff => {
        const cur = Math.max(0, Math.floor(Number(user.records[diff]) || 0));
        const prev = Number(user._lastSyncedRecords[diff]) || 0;
        if (cur !== prev) {
          user.records[diff] = cur;
          user.recordsVersion = (Number(user.recordsVersion) || 0) + 1;
          user.recordTimestamps[diff] = Date.now();
          user.lastNewBestAt = Date.now();
          user.lastNewBestText = `🏆 Updated ${diff.toUpperCase()} Best: ${cur} pts (was ${prev} pts)`;
          syncUserRunsToBestScore(user.username, diff, cur, Date.now());
          logDatabaseEvent(
            'RECORD_EDITED',
            user.username,
            `✏️ ${user.username}'s ${diff.toUpperCase()} record was updated: ${prev} -> ${cur} pts`,
            { difficulty: diff, oldScore: prev, newScore: cur }
          );
        }
      });
    }

    modesToProcess.forEach(diff => {
      const best = Number(user.records[diff]) || 0;
      if (best > 0) {
        const keySet = existingRunKeysByDiff[diff];
        const runKey = `${uKeyLower}:${best}`;
        if (!keySet.has(runKey)) {
          keySet.add(runKey);
          db.runs[diff].push({
            id: crypto.randomBytes(8).toString('hex'),
            username: user.username,
            score: best,
            hidden: false,
            createdAt: (user.recordTimestamps && user.recordTimestamps[diff]) || user.createdAt || Date.now()
          });
        }
      }
    });

    user._lastSyncedRecords = {
      easy: Number(user.records.easy) || 0,
      medium: Number(user.records.medium) || 0,
      hard: Number(user.records.hard) || 0,
      extreme: Number(user.records.extreme) || 0
    };
  }

  // Settle any completed Daily/Weekly leaderboard periods BEFORE pruning older runs
  settleCompletedLeaderboardPeriods(Date.now(), { saveOnAward: false });

  // 3. Prune excess/low historical runs while preserving Top 100 All-Time, active Weekly/Daily, and every player's personal bests!
  const resetBounds = getLeaderboardResetBoundaries();

  modesToProcess.forEach(diff => {
    db.runs[diff] = pruneModeRunsList(db.runs[diff], resetBounds);
  });

  // 4. Rebuild `playerRecordsOverview` sorted by highest all-time best score so `db.json` is super easy to inspect & edit
  cachedLiveAllTimeSkinState = null;
  const sortedUsers = Object.values(db.users)
    .filter(u => u && u.username)
    .sort((a, b) => {
      const maxA = Math.max(Number(a.records?.easy) || 0, Number(a.records?.medium) || 0, Number(a.records?.hard) || 0, Number(a.records?.extreme) || 0);
      const maxB = Math.max(Number(b.records?.easy) || 0, Number(b.records?.medium) || 0, Number(b.records?.hard) || 0, Number(b.records?.extreme) || 0);
      if (maxB !== maxA) return maxB - maxA;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });

  // Pre-index run counts per user in a single O(Runs) pass instead of O(Users * Runs)
  const runCountsByUser = new Map();
  ALL_MODES.forEach(diff => {
    const list = db.runs[diff] || [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r || !r.username) continue;
      const uLower = r.username.toLowerCase();
      let stats = runCountsByUser.get(uLower);
      if (!stats) {
        stats = { easyVis: 0, medVis: 0, hardVis: 0, extremeVis: 0, easyTot: 0, medTot: 0, hardTot: 0, extremeTot: 0 };
        runCountsByUser.set(uLower, stats);
      }
      const isVis = !r.hidden;
      if (diff === 'easy') {
        stats.easyTot++;
        if (isVis) stats.easyVis++;
      } else if (diff === 'medium') {
        stats.medTot++;
        if (isVis) stats.medVis++;
      } else if (diff === 'hard') {
        stats.hardTot++;
        if (isVis) stats.hardVis++;
      } else if (diff === 'extreme') {
        stats.extremeTot++;
        if (isVis) stats.extremeVis++;
      }
    }
  });

  const overview = {};
  for (const u of sortedUsers) {
    const eBest = Number(u.records?.easy) || 0;
    const mBest = Number(u.records?.medium) || 0;
    const hBest = Number(u.records?.hard) || 0;
    const extBest = Number(u.records?.extreme) || 0;
    const allTimeBest = Math.max(eBest, mBest, hBest, extBest);
    const uLower = u.username.toLowerCase();

    const rStats = runCountsByUser.get(uLower) || { easyVis: 0, medVis: 0, hardVis: 0, extremeVis: 0, easyTot: 0, medTot: 0, hardTot: 0, extremeTot: 0 };
    const easySpots = rStats.easyVis;
    const medSpots = rStats.medVis;
    const hardSpots = rStats.hardVis;
    const extSpots = rStats.extremeVis;
    const easyTotalRuns = rStats.easyTot;
    const medTotalRuns = rStats.medTot;
    const hardTotalRuns = rStats.hardTot;
    const extTotalRuns = rStats.extremeTot;
    const hiddenRunsCount = (easyTotalRuns - easySpots) + (medTotalRuns - medSpots) + (hardTotalRuns - hardSpots) + (extTotalRuns - extSpots);

    const latestBestTime = Math.max(
      Number(u.recordTimestamps?.easy) || 0,
      Number(u.recordTimestamps?.medium) || 0,
      Number(u.recordTimestamps?.hard) || 0,
      Number(u.recordTimestamps?.extreme) || 0,
      Number(u.lastNewBestAt) || 0
    );

    if (!u.grantedSkins) u.grantedSkins = [];
    if (!u.adminLockedSkins) u.adminLockedSkins = [];
    if (!Array.isArray(u.unlockedLeaderboardSkins)) u.unlockedLeaderboardSkins = [];
    if (!Array.isArray(u.unlockedBackgrounds)) u.unlockedBackgrounds = [];
    if (!u.selectedBackground || typeof u.selectedBackground !== 'string') u.selectedBackground = 'bg_classic';
    if (!u.loginHistory) u.loginHistory = [];
    if (u.loginHistory.length > DB_RETENTION_LIMITS.maxUserLoginHistory) {
      u.loginHistory = u.loginHistory.slice(0, DB_RETENTION_LIMITS.maxUserLoginHistory);
    }
    if (typeof u.duelElo !== 'number' || Number.isNaN(u.duelElo)) u.duelElo = 1000;
    if (typeof u.duelWins !== 'number' || Number.isNaN(u.duelWins)) u.duelWins = 0;
    if (typeof u.duelLosses !== 'number' || Number.isNaN(u.duelLosses)) u.duelLosses = 0;
    if (typeof u.duelDraws !== 'number' || Number.isNaN(u.duelDraws)) u.duelDraws = 0;
    if (typeof u.duelMatches !== 'number' || Number.isNaN(u.duelMatches)) u.duelMatches = 0;
    if (typeof u.duel2v2Elo !== 'number' || Number.isNaN(u.duel2v2Elo)) u.duel2v2Elo = 1000;
    if (typeof u.duel2v2Wins !== 'number' || Number.isNaN(u.duel2v2Wins)) u.duel2v2Wins = 0;
    if (typeof u.duel2v2Losses !== 'number' || Number.isNaN(u.duel2v2Losses)) u.duel2v2Losses = 0;
    if (typeof u.duel2v2Draws !== 'number' || Number.isNaN(u.duel2v2Draws)) u.duel2v2Draws = 0;
    if (typeof u.duel2v2Matches !== 'number' || Number.isNaN(u.duel2v2Matches)) u.duel2v2Matches = 0;
    if (typeof u.duelCoins !== 'number' || Number.isNaN(u.duelCoins)) u.duelCoins = 0;
    if (typeof u.duelBestMatchPoints !== 'number' || Number.isNaN(u.duelBestMatchPoints)) u.duelBestMatchPoints = 0;
    u.duelBestMatchPoints = Math.max(0, Math.floor(u.duelBestMatchPoints));
    if (u.duelBestMatchBreakdown && typeof u.duelBestMatchBreakdown !== 'object') u.duelBestMatchBreakdown = null;

    // Clean grantedSkins: never count default skins or permanent skins the player already naturally unlocked via scores!
    // Never auto-strip live All-Time leaderboard admin grants because All-Time placement can change dynamically.
    u.grantedSkins = u.grantedSkins.filter(id => {
      if (!id || id === 'classic' || id === 'classic_pipe' || id === 'bg_classic') return false;
      const lbMeta = LEADERBOARD_SKIN_MAP.get(id);
      if (lbMeta && lbMeta.lbTimeframe === 'all') return true;
      return !isSkinNaturallyUnlockedForUser(id, u);
    });

    // Ensure equipped skins are strictly valid for current records, All-Time placement, or granted/case status
    if (u.selectedSkin && !isSkinUnlockedForUser(u.selectedSkin, u)) {
      u.selectedSkin = 'classic';
      u.cosmeticsVersion = (Number(u.cosmeticsVersion) || 0) + 1;
    }
    if (u.selectedPipeSkin && !isSkinUnlockedForUser(u.selectedPipeSkin, u)) {
      u.selectedPipeSkin = 'classic_pipe';
    }
    if (u.selectedBackground && !isSkinUnlockedForUser(u.selectedBackground, u)) {
      u.selectedBackground = 'bg_classic';
    }

    overview[u.username] = {
      username: u.username,
      summary: `🏆 Best: ${allTimeBest} pts (Easy: ${eBest} | Medium: ${mBest} | Hard: ${hBest})`,
      loginStatus: u.lastLoginAt
        ? `🔑 Logged in ${u.loginCount || 1} time(s) • Last login: ${formatReadableTimestamp(u.lastLoginAt)}`
        : `⚪ Registered ${formatReadableTimestamp(u.createdAt)} • Logins tracked: ${u.loginCount || 0}`,
      newBestStatus: u.lastNewBestText || (allTimeBest > 0
        ? `🔥 Personal Bests — Easy: ${eBest}, Medium: ${mBest}, Hard: ${hBest} (Updated: ${formatReadableTimestamp(latestBestTime)})`
        : 'No personal best set yet'),
      records: {
        easy: eBest,
        medium: mBest,
        hard: hBest,
        extreme: extBest
      },
      duelElo: u.duelElo,
      duelWins: u.duelWins,
      duelLosses: u.duelLosses,
      duel2v2Elo: u.duel2v2Elo,
      duel2v2Wins: u.duel2v2Wins,
      duel2v2Losses: u.duel2v2Losses,
      duelCoins: Math.round(Number(u.duelCoins) || 0),
      duelBestMatchPoints: u.duelBestMatchPoints || 0,
      duelBestMatchBreakdown: u.duelBestMatchBreakdown || null,
      allTimeBest,
      leaderboardPlacements: {
        total: easySpots + medSpots + hardSpots + extSpots,
        easy: easySpots,
        medium: medSpots,
        hard: hardSpots,
        extreme: extSpots,
        totalRecordedRuns: easyTotalRuns + medTotalRuns + hardTotalRuns + extTotalRuns,
        hiddenRuns: hiddenRunsCount
      },
      selectedSkin: u.selectedSkin || 'classic',
      selectedPipeSkin: u.selectedPipeSkin || 'classic_pipe',
      selectedBackground: u.selectedBackground || 'bg_classic',
      cosmeticsVersion: Number(u.cosmeticsVersion) || 0,
      unlockedBackgrounds: Array.isArray(u.unlockedBackgrounds) ? u.unlockedBackgrounds : [],
      unlockedLeaderboardSkins: Array.isArray(u.unlockedLeaderboardSkins) ? u.unlockedLeaderboardSkins : [],
      activeAllTimeLbSkins: getUserActiveAllTimeLbSkins(u),
      unlockedQuestIds: (u.trollQuests && u.trollQuests.unlockedIds && typeof u.trollQuests.unlockedIds === 'object')
        ? Object.keys(u.trollQuests.unlockedIds).filter(k => u.trollQuests.unlockedIds[k])
        : [],
      hasCustomImage: Boolean(u.customBackgroundImage),
      hasCustomVideo: Boolean(u.customBackgroundVideo && Array.isArray(u.customBackgroundVideo.frames) && u.customBackgroundVideo.frames.length > 0),
      hasCustomDrawing: Boolean(u.customBackgroundDrawing),
      extremeAccessGranted: Boolean(u.extremeAccessGranted),
      extremeUnlockedNaturally: hasNaturallyUnlockedExtremeMode(u),
      extremeUnlocked: hasUnlockedExtremeMode(u),
      grantedSkins: u.grantedSkins || [],
      adminLockedSkins: u.adminLockedSkins || [],
      banned: Boolean(u.banned),
      banInfo: u.banInfo || null,
      maxAccounts: (typeof u.maxAccounts === 'number' && u.maxAccounts >= 1) ? Math.floor(u.maxAccounts) : null,
      effectiveMaxAccounts: Math.max(1, Math.min(50, Math.floor(Number(u.maxAccounts || (db.adminSettings && db.adminSettings.defaultMaxAccounts) || 5)))),
      overAccountLimit: Boolean(u.overAccountLimit),
      isPrimaryBestAccount: u.isPrimaryBestAccount !== undefined ? Boolean(u.isPrimaryBestAccount) : true,
      primaryBestUsername: u.primaryBestUsername || u.username,
      clusterRank: Number(u.clusterRank) || 1,
      clusterAccountCount: Number(u.clusterAccountCount) || 1,
      loginHistory: (u.loginHistory || []).slice(0, DB_RETENTION_LIMITS.maxOverviewLoginHistory),
      loginCount: u.loginCount || 0,
      lastLoginAtReadable: formatReadableTimestamp(u.lastLoginAt),
      lastNewBestAtReadable: formatReadableTimestamp(latestBestTime),
      createdAtReadable: formatReadableTimestamp(u.createdAt)
    };
  }
  if (!db.loginHistory) db.loginHistory = [];
  if (!Array.isArray(db.duelMatchHighScores)) db.duelMatchHighScores = [];

  // Ensure every registered user's duelBestMatchPoints is reflected in db.duelMatchHighScores (and vice versa)
  const bestInListByUser = new Map();
  for (const entry of db.duelMatchHighScores) {
    if (!entry || !entry.username) continue;
    const uKey = String(entry.username).toLowerCase();
    const pts = Math.max(0, Math.floor(Number(entry.points) || 0));
    if (pts <= 0) continue;
    if (!bestInListByUser.has(uKey) || pts > bestInListByUser.get(uKey)) {
      bestInListByUser.set(uKey, pts);
    }
    const usr = db.users[uKey];
    if (usr && pts > (Number(usr.duelBestMatchPoints) || 0)) {
      usr.duelBestMatchPoints = pts;
      usr.duelBestMatchBreakdown = {
        easyRaw: Number(entry.easyRaw) || 0,
        mediumRaw: Number(entry.mediumRaw) || 0,
        hardRaw: Number(entry.hardRaw) || 0,
        easyPts: Number(entry.easyPts) || 0,
        mediumPts: Number(entry.mediumPts) || 0,
        hardPts: Number(entry.hardPts) || 0,
        opponent: entry.opponent || '',
        achievedAt: Number(entry.createdAt) || Date.now()
      };
      if (overview[usr.username]) {
        overview[usr.username].duelBestMatchPoints = pts;
        overview[usr.username].duelBestMatchBreakdown = usr.duelBestMatchBreakdown;
      }
    }
  }
  for (const u of Object.values(db.users)) {
    if (!u || !u.username) continue;
    const uKey = u.username.toLowerCase();
    const bestPts = Math.max(0, Math.floor(Number(u.duelBestMatchPoints) || 0));
    if (bestPts > 0 && bestPts > (bestInListByUser.get(uKey) || 0)) {
      const bd = u.duelBestMatchBreakdown || {};
      db.duelMatchHighScores.push({
        id: crypto.randomBytes(6).toString('hex'),
        username: u.username,
        points: bestPts,
        easyRaw: Number(bd.easyRaw) || 0,
        mediumRaw: Number(bd.mediumRaw) || 0,
        hardRaw: Number(bd.hardRaw) || 0,
        easyPts: Number(bd.easyPts) || 0,
        mediumPts: Number(bd.mediumPts) || 0,
        hardPts: Number(bd.hardPts) || 0,
        opponent: bd.opponent || '',
        createdAt: Number(bd.achievedAt) || Date.now()
      });
    }
  }
  db.duelMatchHighScores = db.duelMatchHighScores
    .filter(e => e && e.username && Number(e.points) > 0)
    .sort((a, b) => (b.points - a.points) || ((a.createdAt || 0) - (b.createdAt || 0)))
    .slice(0, DB_RETENTION_LIMITS.maxDuelHighScores);

  // Enforce retention caps across log/history collections so db.json stays permanently lightweight
  if (Array.isArray(db.activityFeed) && db.activityFeed.length > DB_RETENTION_LIMITS.maxActivityFeed) {
    db.activityFeed = db.activityFeed.slice(0, DB_RETENTION_LIMITS.maxActivityFeed);
  }
  if (Array.isArray(db.loginHistory) && db.loginHistory.length > DB_RETENTION_LIMITS.maxLoginHistory) {
    db.loginHistory = db.loginHistory.slice(0, DB_RETENTION_LIMITS.maxLoginHistory);
  }
  if (Array.isArray(db.chatMessages) && db.chatMessages.length > DB_RETENTION_LIMITS.maxChatMessages) {
    db.chatMessages = db.chatMessages.slice(-DB_RETENTION_LIMITS.maxChatMessages);
  }
  if (Array.isArray(db.duelMatchHistory) && db.duelMatchHistory.length > DB_RETENTION_LIMITS.maxDuelMatchHistory) {
    db.duelMatchHistory = db.duelMatchHistory.slice(0, DB_RETENTION_LIMITS.maxDuelMatchHistory);
  }
  if (Array.isArray(db.feedbackSubmissions) && db.feedbackSubmissions.length > DB_RETENTION_LIMITS.maxFeedbackSubmissions) {
    db.feedbackSubmissions = db.feedbackSubmissions.slice(0, DB_RETENTION_LIMITS.maxFeedbackSubmissions);
  }

  db.playerRecordsOverview = overview;

  // 5. Update `databaseStatus` summary header at the very top of `db.json`
  const visibleEasy = db.runs.easy.filter(r => !r.hidden);
  const visibleMed = db.runs.medium.filter(r => !r.hidden);
  const visibleHard = db.runs.hard.filter(r => !r.hidden);
  const visibleExtreme = (db.runs.extreme || []).filter(r => !r.hidden);
  const easyChamp = visibleEasy[0] ? `${visibleEasy[0].username} (${visibleEasy[0].score} pts)` : 'None';
  const medChamp = visibleMed[0] ? `${visibleMed[0].username} (${visibleMed[0].score} pts)` : 'None';
  const hardChamp = visibleHard[0] ? `${visibleHard[0].username} (${visibleHard[0].score} pts)` : 'None';
  const extremeChamp = visibleExtreme[0] ? `${visibleExtreme[0].username} (${visibleExtreme[0].score} pts)` : 'None';

  const now = Date.now();
  db.databaseStatus = {
    lastUpdatedISO: new Date(now).toISOString(),
    lastUpdatedReadable: formatReadableTimestamp(now),
    latestEventBanner: (db.databaseStatus && db.databaseStatus.latestEventBanner) ||
      `🟢 Database Active — ${sortedUsers.length} Players & ${db.runs.easy.length + db.runs.medium.length + db.runs.hard.length} Verified Runs`,
    lastEventType: (db.databaseStatus && db.databaseStatus.lastEventType) || 'STARTUP',
    lastEventPlayer: (db.databaseStatus && db.databaseStatus.lastEventPlayer) || 'System',
    currentChampions: {
      easy: easyChamp,
      medium: medChamp,
      hard: hardChamp,
      extreme: extremeChamp
    },
    totalRegisteredPlayers: sortedUsers.length,
    defaultMaxAccounts: Math.max(1, Math.min(50, Math.floor(Number(db.adminSettings && db.adminSettings.defaultMaxAccounts) || 5))),
    totalLeaderboardRuns: {
      easy: db.runs.easy.length,
      medium: db.runs.medium.length,
      hard: db.runs.hard.length,
      extreme: (db.runs.extreme || []).length,
      total: db.runs.easy.length + db.runs.medium.length + db.runs.hard.length + (db.runs.extreme || []).length
    },
    howToViewOrEdit: 'Open /database in your browser OR edit records directly in playerRecordsOverview / users below and save this file!'
  };
}

function loadDatabase(fromWatcher = false) {
  try {
    let parsed = null;
    let shouldPersistInitialCfSeed = false;

    if (isCfWorker()) {
      const cfStore = globalThis.__FLAPPY_CF_STORAGE__;
      if (cfStore && typeof cfStore.loadDbSections === 'function') {
        try {
          const sec = cfStore.loadDbSections();
          if (sec && sec.coreJson) {
            const coreCandidate = JSON.parse(sec.coreJson);
            if (coreCandidate && typeof coreCandidate === 'object' && coreCandidate.users) {
              if (sec.runsJson) {
                try {
                  coreCandidate.runs = JSON.parse(sec.runsJson);
                } catch (_) {}
              }
              parsed = coreCandidate;
              cfRunsDirty = !sec.runsJson;
            }
          }
        } catch (cfSecErr) {
          console.error('⚠️ Warning: Cloudflare SQLite sectioned DB parse failed:', cfSecErr.message);
        }
      }
      if (!parsed && cfStore && typeof cfStore.loadDb === 'function') {
        try {
          const raw = cfStore.loadDb();
          if (raw && typeof raw === 'string') {
            const candidate = JSON.parse(raw);
            if (candidate && typeof candidate === 'object' && candidate.users) {
              parsed = candidate;
              cfRunsDirty = true;
            }
          }
        } catch (cfParseErr) {
          console.error('⚠️ Warning: Cloudflare SQLite DB parse failed:', cfParseErr.message);
        }
      }
      if (!parsed && BUNDLED_DEFAULT_TEMPLATE && typeof BUNDLED_DEFAULT_TEMPLATE === 'object') {
        parsed = BUNDLED_DEFAULT_TEMPLATE;
        shouldPersistInitialCfSeed = true;
        cfRunsDirty = true;
      }
    } else {
      // 1. If runtime DB does not exist, initialize from template or seed
      if (!fs.existsSync(DB_FILE)) {
        if (fs.existsSync(TEMPLATE_FILE)) {
          fs.copyFileSync(TEMPLATE_FILE, DB_FILE);
          console.log('📦 Initialized fresh database from template: ' + TEMPLATE_FILE);
        } else if (fs.existsSync(SEED_FILE)) {
          fs.copyFileSync(SEED_FILE, DB_FILE);
          console.log('📦 Initialized fresh database from seed: ' + SEED_FILE);
        }
      }

      if (fs.existsSync(DB_FILE)) {
        try {
          const raw = fs.readFileSync(DB_FILE, 'utf8');
          const candidate = JSON.parse(raw);
          if (candidate && typeof candidate === 'object' && candidate.users && Object.keys(candidate.users).length > 0) {
            parsed = candidate;
          } else if (candidate && typeof candidate === 'object' && candidate.users) {
            parsed = candidate;
          }
        } catch (parseErr) {
          console.error('⚠️ Warning: db.json was corrupted or unreadable:', parseErr.message);
        }
      }
      // If db.json failed to parse OR has 0 users while a valid backup exists, auto-recover from newest backup!
      if ((!parsed || !parsed.users || Object.keys(parsed.users).length === 0) && fs.existsSync(BACKUPS_DIR)) {
        try {
          const backupFiles = fs.readdirSync(BACKUPS_DIR)
            .filter(f => f.endsWith('.json'))
            .map(f => ({ path: path.join(BACKUPS_DIR, f), mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs }))
            .sort((a, b) => b.mtime - a.mtime);
          for (const bk of backupFiles) {
            try {
              const bkParsed = JSON.parse(fs.readFileSync(bk.path, 'utf8'));
              if (bkParsed && bkParsed.users && Object.keys(bkParsed.users).length > 0) {
                parsed = bkParsed;
                console.log('🛡️ Successfully recovered database from latest valid backup: ' + bk.path);
                break;
              }
            } catch (bkErr) {
              console.error('Failed to parse backup:', bkErr.message);
            }
          }
        } catch (_) {}
      }
    }

    // 2. Safe schema migration and default field enforcement
    if (parsed && typeof parsed.users === 'object') {
      hydrateUsersMediaFromDisk(parsed.users);
      db = {
        databaseStatus: parsed.databaseStatus || {},
        playerRecordsOverview: parsed.playerRecordsOverview || {},
        activityFeed: Array.isArray(parsed.activityFeed) ? parsed.activityFeed : [],
        loginHistory: Array.isArray(parsed.loginHistory) ? parsed.loginHistory : [],
        adminSettings: (parsed.adminSettings && typeof parsed.adminSettings === 'object') ? parsed.adminSettings : {},
        banRegistry: (parsed.banRegistry && typeof parsed.banRegistry === 'object' && typeof parsed.banRegistry.groups === 'object')
          ? parsed.banRegistry
          : { groups: {} },
        leaderboardSkinLedger: (parsed.leaderboardSkinLedger && typeof parsed.leaderboardSkinLedger === 'object')
          ? parsed.leaderboardSkinLedger
          : null,
        globalAnnouncements: Array.isArray(parsed.globalAnnouncements) ? parsed.globalAnnouncements : [],
        giveaways: Array.isArray(parsed.giveaways) ? parsed.giveaways : [],
        feedbackSubmissions: Array.isArray(parsed.feedbackSubmissions) ? parsed.feedbackSubmissions : [],
        users: parsed.users || {},
        runs: parsed.runs || { easy: [], medium: [], hard: [], extreme: [] },
        duelMatchHighScores: Array.isArray(parsed.duelMatchHighScores) ? parsed.duelMatchHighScores : [],
        duelMatchHistory: Array.isArray(parsed.duelMatchHistory) ? parsed.duelMatchHistory : [],
        sessions: parsed.sessions || {},
        chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages : []
      };
    }

    if (!db.banRegistry || typeof db.banRegistry !== 'object' || typeof db.banRegistry.groups !== 'object') {
      db.banRegistry = { groups: {} };
    }
    if (!db.adminSettings || typeof db.adminSettings !== 'object') {
      db.adminSettings = {};
    }
    if (typeof db.adminSettings.defaultMaxAccounts !== 'number' || !Number.isFinite(db.adminSettings.defaultMaxAccounts) || db.adminSettings.defaultMaxAccounts < 1) {
      db.adminSettings.defaultMaxAccounts = 5;
    }

    // Guarantee runs structure exists
    if (!db.runs || typeof db.runs !== 'object') {
      db.runs = { easy: [], medium: [], hard: [], extreme: [] };
    }
    ALL_MODES.forEach(diff => {
      if (!Array.isArray(db.runs[diff])) db.runs[diff] = [];
    });
    if (!Array.isArray(db.duelMatchHighScores)) db.duelMatchHighScores = [];
    if (!Array.isArray(db.duelMatchHistory)) db.duelMatchHistory = [];

    if (db.activityFeed.length === 0) {
      logDatabaseEvent(
        'DATABASE_READY',
        'System',
        '🚀 3D Flappy Bird Live Database initialized with all player accounts & Top 100 leaderboard records.'
      );
    }

    invalidateLeaderboardCaches();
    syncAndRebuildOverview(fromWatcher);
    enrichOverviewWithClientSignals();
    if (!fromWatcher) {
      if (!isCfWorker()) {
        saveDatabase(false);
      } else if (shouldPersistInitialCfSeed) {
        cfDbDirty = true;
        cfRunsDirty = true;
        writeOrderedDbToDisk(false);
      }
    }
  } catch (err) {
    console.error('Error loading database:', err.message);
  }
}

let lastBackupTimestamp = 0;
let pendingSaveTimer = null;
let diskWriteInFlight = false;
let diskWritePendingAgain = false;
const IS_PRODUCTION_ENV = Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');

function getFullDatabaseSnapshot() {
  try {
    settleExpiredGiveaways(Date.now());
  } catch (_) {}
  return {
    ...db,
    databaseStatus: db.databaseStatus || {},
    playerRecordsOverview: db.playerRecordsOverview || {},
    activityFeed: Array.isArray(db.activityFeed) ? db.activityFeed : [],
    loginHistory: Array.isArray(db.loginHistory) ? db.loginHistory : [],
    adminSettings: (db.adminSettings && typeof db.adminSettings === 'object') ? db.adminSettings : {},
    banRegistry: (db.banRegistry && typeof db.banRegistry === 'object') ? db.banRegistry : { groups: {} },
    leaderboardSkinLedger: db.leaderboardSkinLedger || null,
    globalAnnouncements: Array.isArray(db.globalAnnouncements) ? db.globalAnnouncements : [],
    giveaways: Array.isArray(db.giveaways) ? db.giveaways : [],
    feedbackSubmissions: Array.isArray(db.feedbackSubmissions) ? db.feedbackSubmissions : [],
    users: (db.users && typeof db.users === 'object') ? db.users : {},
    runs: (db.runs && typeof db.runs === 'object') ? db.runs : { easy: [], medium: [], hard: [], extreme: [] },
    duelMatchHighScores: Array.isArray(db.duelMatchHighScores) ? db.duelMatchHighScores : [],
    duelMatchHistory: Array.isArray(db.duelMatchHistory) ? db.duelMatchHistory : [],
    sessions: (db.sessions && typeof db.sessions === 'object') ? db.sessions : {},
    chatMessages: Array.isArray(db.chatMessages) ? db.chatMessages : []
  };
}

const syncedUserMediaVersions = new Map();

function getUserMediaFilePath(uKey) {
  const safeKey = String(uKey || '').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 64) || 'unknown';
  return path.join(MEDIA_DIR, `${safeKey}.json`);
}

function hydrateUsersMediaFromDisk(usersObj) {
  if (!usersObj || typeof usersObj !== 'object') return;
  const cfStore = isCfWorker() ? globalThis.__FLAPPY_CF_STORAGE__ : null;
  for (const [uKey, u] of Object.entries(usersObj)) {
    if (!u || typeof u !== 'object') continue;
    const hasRef = u.customBackgroundImage === '__mediaFile__' ||
      u.customBackgroundDrawing === '__mediaFile__' ||
      u.customBackgroundVideo === '__mediaFile__';
    if (!hasRef) continue;
    try {
      let m = null;
      if (cfStore && typeof cfStore.loadUserMedia === 'function') {
        const rawM = cfStore.loadUserMedia(uKey);
        if (rawM) m = JSON.parse(rawM);
      } else if (!isCfWorker()) {
        const mPath = getUserMediaFilePath(uKey);
        if (fs.existsSync(mPath)) {
          m = JSON.parse(fs.readFileSync(mPath, 'utf8'));
        }
      }
      if (m) {
        if (u.customBackgroundImage === '__mediaFile__') u.customBackgroundImage = m.customBackgroundImage || null;
        if (u.customBackgroundDrawing === '__mediaFile__') u.customBackgroundDrawing = m.customBackgroundDrawing || null;
        if (u.customBackgroundVideo === '__mediaFile__') u.customBackgroundVideo = m.customBackgroundVideo || null;
        syncedUserMediaVersions.set(uKey, Number(u.customBgUpdatedAt) || 1);
      } else {
        if (u.customBackgroundImage === '__mediaFile__') u.customBackgroundImage = null;
        if (u.customBackgroundDrawing === '__mediaFile__') u.customBackgroundDrawing = null;
        if (u.customBackgroundVideo === '__mediaFile__') u.customBackgroundVideo = null;
      }
    } catch (_) {
      if (u.customBackgroundImage === '__mediaFile__') u.customBackgroundImage = null;
      if (u.customBackgroundDrawing === '__mediaFile__') u.customBackgroundDrawing = null;
      if (u.customBackgroundVideo === '__mediaFile__') u.customBackgroundVideo = null;
    }
  }
}

function syncExternalUserMediaFilesAndStrip(usersObj) {
  if (!usersObj || typeof usersObj !== 'object') return {};
  const cfStore = isCfWorker() ? globalThis.__FLAPPY_CF_STORAGE__ : null;
  const lightUsers = {};
  for (const [uKey, u] of Object.entries(usersObj)) {
    if (!u || typeof u !== 'object') continue;
    const hasHeavyMedia = Boolean(u.customBackgroundImage || u.customBackgroundDrawing || u.customBackgroundVideo);
    if (!hasHeavyMedia) {
      lightUsers[uKey] = u;
      continue;
    }
    const ver = Number(u.customBgUpdatedAt) || 1;
    if (cfStore && typeof cfStore.saveUserMedia === 'function') {
      if (syncedUserMediaVersions.get(uKey) !== ver) {
        try {
          const mPayload = JSON.stringify({
            customBackgroundImage: u.customBackgroundImage || null,
            customBackgroundDrawing: u.customBackgroundDrawing || null,
            customBackgroundVideo: u.customBackgroundVideo || null,
            customBgUpdatedAt: ver
          });
        const savedMediaOk = cfStore.saveUserMedia(uKey, ver, mPayload);
        if (savedMediaOk === false) {
          lightUsers[uKey] = u;
          continue;
        }
        syncedUserMediaVersions.set(uKey, ver);
        } catch (_) {
          lightUsers[uKey] = u;
          continue;
        }
      }
      lightUsers[uKey] = {
        ...u,
        ...(u.customBackgroundImage ? { customBackgroundImage: '__mediaFile__' } : {}),
        ...(u.customBackgroundDrawing ? { customBackgroundDrawing: '__mediaFile__' } : {}),
        ...(u.customBackgroundVideo ? { customBackgroundVideo: '__mediaFile__' } : {})
      };
      continue;
    }
    const mPath = getUserMediaFilePath(uKey);
    if (syncedUserMediaVersions.get(uKey) !== ver || !fs.existsSync(mPath)) {
      try {
        if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });
        const mPayload = JSON.stringify({
          customBackgroundImage: u.customBackgroundImage || null,
          customBackgroundDrawing: u.customBackgroundDrawing || null,
          customBackgroundVideo: u.customBackgroundVideo || null,
          customBgUpdatedAt: ver
        });
        const mTmp = `${mPath}.tmp.${process.pid}`;
        fs.writeFileSync(mTmp, mPayload, 'utf8');
        try { fs.renameSync(mTmp, mPath); } catch (_) {
          fs.copyFileSync(mTmp, mPath);
          try { fs.unlinkSync(mTmp); } catch (__) {}
        }
        syncedUserMediaVersions.set(uKey, ver);
      } catch (_) {
        lightUsers[uKey] = u;
        continue;
      }
    }
    lightUsers[uKey] = {
      ...u,
      ...(u.customBackgroundImage ? { customBackgroundImage: '__mediaFile__' } : {}),
      ...(u.customBackgroundDrawing ? { customBackgroundDrawing: '__mediaFile__' } : {}),
      ...(u.customBackgroundVideo ? { customBackgroundVideo: '__mediaFile__' } : {})
    };
  }
  return lightUsers;
}

function buildOrderedDbSnapshotString(forcePretty = false, externalizeMedia = false) {
  const orderedDb = getFullDatabaseSnapshot();
  // Externalizing multi-MB base64 drawings/videos into data/media/<user>.json keeps hot db.json writes ~1.2 MB
  // and eliminates multi-second V8 GC pauses / OOM kills on Render Free (512 MB RAM)!
  const payloadObj = externalizeMedia
    ? { ...orderedDb, users: syncExternalUserMediaFilesAndStrip(orderedDb.users) }
    : orderedDb;
  return (IS_PRODUCTION_ENV && !forcePretty)
    ? JSON.stringify(payloadObj)
    : JSON.stringify(payloadObj, null, 2);
}

function writeOrderedDbToDisk(forceBackup = false) {
  if (isCfWorker()) {
    try {
      const cfStore = globalThis.__FLAPPY_CF_STORAGE__;
      if (!cfStore) return;
      const orderedDb = getFullDatabaseSnapshot();
      const lightUsers = syncExternalUserMediaFilesAndStrip(orderedDb.users);
      if (typeof cfStore.saveDbSections === 'function') {
        const coreObj = {
          databaseStatus: orderedDb.databaseStatus,
          activityFeed: orderedDb.activityFeed,
          loginHistory: orderedDb.loginHistory,
          adminSettings: orderedDb.adminSettings,
          banRegistry: orderedDb.banRegistry,
          leaderboardSkinLedger: orderedDb.leaderboardSkinLedger,
          globalAnnouncements: orderedDb.globalAnnouncements,
          giveaways: orderedDb.giveaways,
          feedbackSubmissions: orderedDb.feedbackSubmissions,
          users: lightUsers,
          duelMatchHighScores: orderedDb.duelMatchHighScores,
          duelMatchHistory: orderedDb.duelMatchHistory,
          sessions: orderedDb.sessions,
          chatMessages: orderedDb.chatMessages
        };
        const coreJson = JSON.stringify(coreObj);
        const runsJson = cfRunsDirty ? JSON.stringify(orderedDb.runs) : null;
        if (coreJson && coreJson.length >= 20) {
          const savedOk = cfStore.saveDbSections(coreJson, runsJson);
          if (savedOk !== false) {
            cfDbDirty = false;
            cfRunsDirty = false;
            cfFlushUrgent = false;
            cfLastFlushAt = Date.now();
          }
        }
        return;
      }
      if (typeof cfStore.saveDb !== 'function') return;
      const payloadObj = { ...orderedDb, users: lightUsers };
      const jsonStr = JSON.stringify(payloadObj);
      if (jsonStr && jsonStr.length >= 20) {
        const savedOk = cfStore.saveDb(jsonStr);
        if (savedOk !== false) {
          cfDbDirty = false;
          cfRunsDirty = false;
          cfFlushUrgent = false;
          cfLastFlushAt = Date.now();
        }
      }
    } catch (err) {
      console.error('Error saving Cloudflare SQLite database:', err && err.message ? err.message : err);
    }
    return;
  }
  try {
    isInternalWrite = true;
    lastInternalWriteAt = Date.now();
    const jsonStr = buildOrderedDbSnapshotString(false, true);
    if (!jsonStr || jsonStr.length < 20) {
      isInternalWrite = false;
      return;
    }
    const tmpFile = `${DB_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, jsonStr, 'utf8');
    try {
      fs.renameSync(tmpFile, DB_FILE);
    } catch (renameErr) {
      fs.copyFileSync(tmpFile, DB_FILE);
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }

    try {
      const stat = fs.statSync(DB_FILE);
      lastInternalSavedMtime = stat.mtimeMs;
    } catch (_) {}

    const now = Date.now();
    if (forceBackup || now - lastBackupTimestamp > 15 * 60 * 1000) {
      lastBackupTimestamp = now;
      try {
        const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
        const backupTarget = path.join(BACKUPS_DIR, `db-backup-${stamp}.json`);
        fs.writeFileSync(backupTarget, jsonStr, 'utf8');
        pruneBackups(DB_RETENTION_LIMITS.maxBackups);
      } catch (backupErr) {
        console.error('Backup write error:', backupErr.message);
      }
    }

    const resetTimer = setTimeout(() => { isInternalWrite = false; }, 1200);
    if (typeof resetTimer.unref === 'function') resetTimer.unref();
  } catch (err) {
    isInternalWrite = false;
    console.error('Error saving database:', err.message);
  }
}

async function writeOrderedDbToDiskAsync() {
  if (diskWriteInFlight) {
    diskWritePendingAgain = true;
    return;
  }
  diskWriteInFlight = true;
  try {
    do {
      diskWritePendingAgain = false;
      isInternalWrite = true;
      lastInternalWriteAt = Date.now();
      const jsonStr = buildOrderedDbSnapshotString(false, true);
      if (!jsonStr || jsonStr.length < 20) continue;
      const tmpFile = `${DB_FILE}.tmp.${process.pid}`;
      await fs.promises.writeFile(tmpFile, jsonStr, 'utf8');
      try {
        await fs.promises.rename(tmpFile, DB_FILE);
      } catch (_) {
        await fs.promises.copyFile(tmpFile, DB_FILE);
        try { await fs.promises.unlink(tmpFile); } catch (_) {}
      }

      try {
        const stat = await fs.promises.stat(DB_FILE);
        lastInternalSavedMtime = stat.mtimeMs;
      } catch (_) {}

      const now = Date.now();
      if (now - lastBackupTimestamp > 15 * 60 * 1000) {
        lastBackupTimestamp = now;
        try {
          const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
          const backupTarget = path.join(BACKUPS_DIR, `db-backup-${stamp}.json`);
          await fs.promises.writeFile(backupTarget, jsonStr, 'utf8');
          pruneBackups(DB_RETENTION_LIMITS.maxBackups);
        } catch (backupErr) {
          console.error('Backup write error:', backupErr.message);
        }
      }
    } while (diskWritePendingAgain);

    const resetTimer = setTimeout(() => { isInternalWrite = false; }, 1200);
    if (typeof resetTimer.unref === 'function') resetTimer.unref();
  } catch (err) {
    isInternalWrite = false;
    console.error('Error saving database asynchronously:', err.message);
  } finally {
    diskWriteInFlight = false;
  }
}

// Optional Automatic Cloud Persistence (GitHub Contents API) so Render Free restarts NEVER wipe daily records!
// Configure on Render env vars: GITHUB_BACKUP_TOKEN, GITHUB_BACKUP_REPO ("owner/repo"), optional GITHUB_BACKUP_BRANCH (default "main"), GITHUB_BACKUP_PATH (default "data/db.json")
let cloudBackupTimer = null;
let cloudBackupInFlight = false;
let cloudBackupDirty = false;
let lastCloudBackupAt = 0;

function getCloudBackupConfig() {
  const token = (process.env.GITHUB_BACKUP_TOKEN || '').trim();
  const repo = (process.env.GITHUB_BACKUP_REPO || '').trim();
  if (!token || !repo || !repo.includes('/')) return null;
  const branch = (process.env.GITHUB_BACKUP_BRANCH || 'main').trim();
  const filePath = (process.env.GITHUB_BACKUP_PATH || 'data/db.json').trim().replace(/^\/+/, '');
  return { token, repo, branch, filePath };
}

function githubApiRequest(method, apiPath, token, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const payloadStr = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = https.request({
      hostname: 'api.github.com',
      path: apiPath,
      method,
      headers: {
        'User-Agent': 'FlappyBird3D-CloudBackup/1.0',
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        ...(payloadStr ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payloadStr) } : {})
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: data ? JSON.parse(data) : null });
        } catch (_) {
          resolve({ status: res.statusCode, json: null, raw: data });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => {
      req.destroy(new Error('GitHub cloud backup request timed out'));
    });
    if (payloadStr) req.write(payloadStr);
    req.end();
  });
}

async function pushCloudBackupNow() {
  const cfg = getCloudBackupConfig();
  if (!cfg || cloudBackupInFlight) return false;
  cloudBackupInFlight = true;
  cloudBackupDirty = false;
  try {
    const apiPath = `/repos/${cfg.repo}/contents/${cfg.filePath}`;
    const getRes = await githubApiRequest('GET', `${apiPath}?ref=${encodeURIComponent(cfg.branch)}`, cfg.token);
    const existingSha = (getRes.status === 200 && getRes.json && getRes.json.sha) ? getRes.json.sha : undefined;
    const jsonStr = buildOrderedDbSnapshotString(false);
    if (!jsonStr || jsonStr.length < 20) return false;
    const putBody = {
      message: `Auto-backup live Flappy Bird 3D DB (${new Date().toISOString()})`,
      content: Buffer.from(jsonStr, 'utf8').toString('base64'),
      branch: cfg.branch,
      ...(existingSha ? { sha: existingSha } : {})
    };
    const putRes = await githubApiRequest('PUT', apiPath, cfg.token, putBody);
    if (putRes.status === 200 || putRes.status === 201) {
      lastCloudBackupAt = Date.now();
      return true;
    }
    return false;
  } catch (err) {
    console.warn('Cloud backup push skipped:', err && err.message ? err.message : err);
    return false;
  } finally {
    cloudBackupInFlight = false;
  }
}

function scheduleCloudBackupIfConfigured(isImportant = false) {
  const cfg = getCloudBackupConfig();
  if (!cfg) return;
  cloudBackupDirty = true;
  if (cloudBackupTimer) return;
  const elapsed = Date.now() - lastCloudBackupAt;
  const minIntervalMs = isImportant ? 90 * 1000 : 180 * 1000;
  const delayMs = Math.max(8000, minIntervalMs - elapsed);
  cloudBackupTimer = setTimeout(() => {
    cloudBackupTimer = null;
    if (cloudBackupDirty) {
      pushCloudBackupNow().catch(() => {});
    }
  }, delayMs);
  if (typeof cloudBackupTimer.unref === 'function') cloudBackupTimer.unref();
}

async function flushCloudBackupSyncOrNow() {
  if (cloudBackupTimer) {
    clearTimeout(cloudBackupTimer);
    cloudBackupTimer = null;
  }
  if (cloudBackupDirty && getCloudBackupConfig()) {
    await pushCloudBackupNow().catch(() => {});
  }
}

async function restoreFromCloudBackupIfNewer() {
  const cfg = getCloudBackupConfig();
  if (!cfg) return false;
  try {
    const apiPath = `/repos/${cfg.repo}/contents/${cfg.filePath}?ref=${encodeURIComponent(cfg.branch)}`;
    const getRes = await githubApiRequest('GET', apiPath, cfg.token);
    if (getRes.status !== 200 || !getRes.json || !getRes.json.content) return false;
    const rawStr = Buffer.from(String(getRes.json.content).replace(/\s+/g, ''), 'base64').toString('utf8');
    const remoteDb = JSON.parse(rawStr);
    if (!remoteDb || !remoteDb.users || typeof remoteDb.users !== 'object') return false;

    const localTs = Date.parse(db && db.databaseStatus && db.databaseStatus.lastUpdatedISO || '') || 0;
    const remoteTs = Date.parse(remoteDb.databaseStatus && remoteDb.databaseStatus.lastUpdatedISO || '') || 0;
    const countRuns = (d) => ALL_MODES.reduce((acc, m) => acc + ((d && d.runs && Array.isArray(d.runs[m])) ? d.runs[m].length : 0), 0);
    const localRuns = countRuns(db);
    const remoteRuns = countRuns(remoteDb);

    if (remoteTs > localTs || remoteRuns > localRuns) {
      fs.writeFileSync(DB_FILE, JSON.stringify(remoteDb), 'utf8');
      loadDatabase(false);
      console.log(`☁️ Restored newer cloud backup from GitHub (${Object.keys(remoteDb.users).length} users, ${remoteRuns} runs)!`);
      return true;
    }
    return false;
  } catch (err) {
    console.warn('Cloud backup startup restore skipped:', err && err.message ? err.message : err);
    return false;
  }
}

function saveDatabase(forceBackup = false, opts = {}) {
  try {
    lastInternalWriteAt = Date.now();
    if (!opts || !opts.keepLeaderboardCache) {
      invalidateLeaderboardCaches();
    }
    cachedAllRunsAdmin = null;
    if (!opts || !opts.skipOverviewSync) {
      syncAndRebuildOverview(false, (opts && opts.onlyDiff) || null);
      enrichOverviewWithClientSignals();
    } else if (!opts || !opts.keepLeaderboardCache) {
      reconcileUsersLostAllTimeSkins();
    }

    if (isCfWorker()) {
      cfDbDirty = true;
      if (!opts || (!opts.runsUnchanged && !opts.keepLeaderboardCache)) {
        cfRunsDirty = true;
      }
      if (!opts || !opts.deferred) {
        cfFlushUrgent = true;
      }
      if (forceBackup) {
        writeOrderedDbToDisk(false);
      }
      return;
    }

    if (forceBackup) {
      if (pendingSaveTimer) {
        clearTimeout(pendingSaveTimer);
        pendingSaveTimer = null;
      }
      writeOrderedDbToDisk(true);
      scheduleCloudBackupIfConfigured(true);
    } else {
      // On Render Free (0.1 shared vCPU + throttled disk), coalesce routine saves to 3s & urgent run saves to 450ms
      // to eliminate disk/GC storms while keeping records safely persisted!
      const debounceMs = (opts && opts.urgent)
        ? (IS_PRODUCTION_ENV ? 450 : 55)
        : (IS_PRODUCTION_ENV ? 3000 : 80);
      if (pendingSaveTimer) {
        if (opts && opts.urgent) {
          clearTimeout(pendingSaveTimer);
          pendingSaveTimer = null;
        } else {
          scheduleCloudBackupIfConfigured(false);
          return;
        }
      }
      pendingSaveTimer = setTimeout(() => {
        pendingSaveTimer = null;
        writeOrderedDbToDiskAsync();
      }, debounceMs);
      if (typeof pendingSaveTimer.unref === 'function') {
        pendingSaveTimer.unref();
      }
      scheduleCloudBackupIfConfigured(Boolean(opts && opts.urgent));
    }
  } catch (err) {
    console.error('Error scheduling database save:', err.message);
  }
}

function flushCfDatabaseIfDirty(forceNow = false) {
  if (!isCfWorker() || !cfDbDirty) return;
  if (!forceNow && !cfFlushUrgent && (Date.now() - cfLastFlushAt) < CF_DEFERRED_FLUSH_INTERVAL_MS) {
    return;
  }
  writeOrderedDbToDisk(false);
}

function flushPendingSaveSync() {
  if (isCfWorker()) {
    flushCfDatabaseIfDirty();
    return;
  }
  if (pendingSaveTimer || diskWritePendingAgain) {
    if (pendingSaveTimer) {
      clearTimeout(pendingSaveTimer);
      pendingSaveTimer = null;
    }
    diskWritePendingAgain = false;
    writeOrderedDbToDisk(false);
  }
}

try {
  process.on('exit', () => {
    flushPendingSaveSync();
  });
} catch (_) {}

/**
 * Bulk reset of all records is disabled to protect all-time, weekly, and daily leaderboards.
 * MeDonut can add, edit, or delete individual records at any time.
 */
function resetAllRecordsAdmin() {
  return {
    ok: false,
    error: 'Bulk reset of all records is disabled. Use individual player/run controls to add, edit, or delete records.'
  };
}

// Watch `data/db.json` ONLY in local dev so Render/Cloudflare NEVER false-triggers a blocking reload!
if (!IS_PRODUCTION_ENV && !IS_CF_WORKER) {
  fs.watchFile(DB_FILE, { interval: 2500, persistent: false }, (curr, prev) => {
    if (isInternalWrite || pendingSaveTimer !== null) return;
    if (lastInternalWriteAt && (Date.now() - lastInternalWriteAt < 4000)) return;
    if (lastInternalSavedMtime && Math.abs(curr.mtimeMs - lastInternalSavedMtime) < 250) return;
    if (curr.mtimeMs !== prev.mtimeMs) {
      console.log('🔄 Detected genuine external edit to data/db.json — reloading & syncing records...');
      loadDatabase(true);
    }
  });
}

/**
 * Builds the 3-Difficulty Leaderboards for a specific timeframe (all, weekly, daily).
 * - all: all-time non-hidden records
 * - weekly: runs achieved since the most recent Monday 07:00:00 Danish Time
 * - daily: runs achieved since the most recent 07:00:00 Danish Time
 */
function buildLeaderboards(limit = 100, timeframe = 'all', nowMs = null) {
  const effectiveNow = typeof nowMs === 'number' ? nowMs : Date.now();
  const boundaries = getLeaderboardResetBoundaries(effectiveNow);
  const dayKey = boundaries.daily.currentResetMs;
  const weekKey = boundaries.weekly.currentResetMs;
  const cacheable = typeof nowMs !== 'number';
  const cacheKey = `${limit || 0}:${timeframe || 'all'}`;

  if (cacheable) {
    if (cachedLbDayKey !== dayKey || cachedLbWeekKey !== weekKey) {
      cachedLeaderboards.clear();
      cachedAllLeaderboards.clear();
      cachedLbDayKey = dayKey;
      cachedLbWeekKey = weekKey;
      settleCompletedLeaderboardPeriods(effectiveNow, { saveOnAward: true });
    }
    if (cachedLeaderboards.has(cacheKey)) {
      return cachedLeaderboards.get(cacheKey);
    }
  }

  let minCreatedAt = 0;
  if (timeframe === 'daily') {
    minCreatedAt = dayKey;
  } else if (timeframe === 'weekly') {
    minCreatedAt = weekKey;
  }

  const result = { easy: [], medium: [], hard: [], extreme: [] };

  ['easy', 'medium', 'hard', 'extreme'].forEach(diff => {
    const runsList = (db.runs && Array.isArray(db.runs[diff])) ? db.runs[diff] : [];
    const filtered = [];
    for (let i = 0; i < runsList.length; i++) {
      const entry = runsList[i];
      if (!entry || typeof entry.score !== 'number' || entry.score <= 0 || entry.hidden) continue;
      const usr = entry.username && db.users && db.users[String(entry.username).toLowerCase()];
      if (usr && (usr.banned || usr.overAccountLimit)) continue;
      if (minCreatedAt > 0 && (!entry.createdAt || entry.createdAt < minCreatedAt)) continue;
      if (!entry.adminOverride) {
        if (entry.isWithinDanishWindow === undefined) {
          entry.isWithinDanishWindow = isWithinDanishWindow(entry.createdAt);
        }
        if (!entry.isWithinDanishWindow) continue;
      }
      filtered.push(entry);
    }

    filtered.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });

    const sliced = (limit && limit > 0) ? filtered.slice(0, limit) : filtered;
    result[diff] = sliced.map((entry, idx) => ({
      id: entry.id,
      username: entry.username,
      score: entry.score,
      rank: idx + 1,
      updatedAt: entry.createdAt
    }));
  });

  if (cacheable) {
    cachedLeaderboards.set(cacheKey, result);
  }
  return result;
}

/**
 * Builds all 3 timeframes (All Time, Weekly, Daily) simultaneously along with reset boundaries
 */
function buildAllTimeframeLeaderboards(limit = 100, nowMs = null) {
  const effectiveNow = typeof nowMs === 'number' ? nowMs : Date.now();
  const boundaries = getLeaderboardResetBoundaries(effectiveNow);
  if (typeof nowMs !== 'number') {
    const dayKey = boundaries.daily.currentResetMs;
    const weekKey = boundaries.weekly.currentResetMs;
    if (cachedLbDayKey !== dayKey || cachedLbWeekKey !== weekKey) {
      cachedLeaderboards.clear();
      cachedAllLeaderboards.clear();
      cachedLbDayKey = dayKey;
      cachedLbWeekKey = weekKey;
      settleCompletedLeaderboardPeriods(effectiveNow, { saveOnAward: true });
    }
    const cKey = String(limit || 0);
    if (cachedAllLeaderboards.has(cKey)) {
      const cached = cachedAllLeaderboards.get(cKey);
      return { ...cached, resetBoundaries: boundaries };
    }
    const payload = {
      all: buildLeaderboards(limit, 'all'),
      weekly: buildLeaderboards(limit, 'weekly'),
      daily: buildLeaderboards(limit, 'daily')
    };
    cachedAllLeaderboards.set(cKey, payload);
    return { ...payload, resetBoundaries: boundaries };
  }
  return {
    all: buildLeaderboards(limit, 'all', effectiveNow),
    weekly: buildLeaderboards(limit, 'weekly', effectiveNow),
    daily: buildLeaderboards(limit, 'daily', effectiveNow),
    resetBoundaries: boundaries
  };
}

/**
 * Records a user login (password login or quick-switch) in the database and audit history
 */
function recordUserLogin(user, method = 'login') {
  const now = Date.now();
  user.loginCount = (Number(user.loginCount) || 0) + 1;
  user.lastLoginAt = now;
  user.lastLoginReadable = formatReadableTimestamp(now);
  user.lastLoginMethod = method;

  if (!user.loginHistory) user.loginHistory = [];
  user.loginHistory.unshift({
    timestamp: now,
    readable: formatReadableTimestamp(now),
    method: method || 'login',
    loginNumber: user.loginCount
  });
  if (user.loginHistory.length > DB_RETENTION_LIMITS.maxUserLoginHistory) {
    user.loginHistory.length = DB_RETENTION_LIMITS.maxUserLoginHistory;
  }

  if (!db.loginHistory) db.loginHistory = [];
  db.loginHistory.unshift({
    id: 'login_' + now + '_' + Math.random().toString(36).substr(2, 6),
    username: user.username,
    timestamp: now,
    readable: formatReadableTimestamp(now),
    method: method || 'login',
    loginCount: user.loginCount,
    records: { ...(user.records || {}) }
  });
  if (db.loginHistory.length > DB_RETENTION_LIMITS.maxLoginHistory) {
    db.loginHistory.length = DB_RETENTION_LIMITS.maxLoginHistory;
  }

  const r = user.records || { easy: 0, medium: 0, hard: 0, extreme: 0 };
  const msg = `🔑 ${user.username} logged in (${method === 'quick-switch' ? 'Quick Login' : 'Password Login'} #${user.loginCount}) — Current Bests: Easy ${r.easy || 0} | Medium ${r.medium || 0} | Hard ${r.hard || 0}`;

  logDatabaseEvent('LOGIN', user.username, msg, {
    loginCount: user.loginCount,
    records: { ...r }
  });
  if (db.playerRecordsOverview && db.playerRecordsOverview[user.username]) {
    db.playerRecordsOverview[user.username].loginStatus =
      `🔑 Logged in ${user.loginCount || 1} time(s) • Last login: ${user.lastLoginReadable}`;
  }
  saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true });
}

/**
 * Records a verified game run and checks/logs if the player achieved a NEW BEST!
 * Runs achieved outside 07:50 - 14:10 Danish Time are automatically saved with hidden: true
 * so they do not show on the public leaderboard.
 */
function recordVerifiedRun(user, diffKey, verifiedScore) {
  const now = Date.now();
  if (!user.records) user.records = { easy: 0, medium: 0, hard: 0, extreme: 0 };
  if (!user.recordTimestamps) user.recordTimestamps = { easy: 0, medium: 0, hard: 0, extreme: 0 };

  const withinWindow = isWithinDanishWindow(now);
  const previousBest = Number(user.records[diffKey]) || 0;
  let isNewRecord = false;
  let autoHidden = false;

  if (withinWindow) {
    if (verifiedScore > previousBest) {
      user.records[diffKey] = verifiedScore;
      user.recordsVersion = (Number(user.recordsVersion) || 0) + 1;
      user.recordTimestamps[diffKey] = now;
      user.lastNewBestAt = now;
      user.lastNewBestReadable = formatReadableTimestamp(now);
      user.lastNewBestMode = diffKey;
      user.lastNewBestScore = verifiedScore;
      user.lastNewBestPrevious = previousBest;
      user.lastNewBestText = `🔥 NEW BEST in ${diffKey.toUpperCase()}: ${verifiedScore} pts (beat old best of ${previousBest} pts on ${formatReadableTimestamp(now)})`;
      isNewRecord = true;

      logDatabaseEvent(
        'NEW_BEST',
        user.username,
        `🏆 NEW BEST! ${user.username} achieved a new ${diffKey.toUpperCase()} record of ${verifiedScore} pts! (Previous best: ${previousBest} pts)`,
        {
          difficulty: diffKey,
          newBest: verifiedScore,
          previousBest,
          records: { ...user.records }
        }
      );
    } else {
      logDatabaseEvent(
        'VERIFIED_RUN',
        user.username,
        `🎮 ${user.username} finished a verified ${diffKey.toUpperCase()} run with ${verifiedScore} pts (Personal Best: ${previousBest} pts)`,
        {
          difficulty: diffKey,
          score: verifiedScore,
          personalBest: previousBest
        }
      );
    }
  } else {
    // Achieved on weekend or outside Danish competition hours -> Automatically hidden from leaderboard!
    autoHidden = true;
    logDatabaseEvent(
      'OFF_HOURS_RUN',
      user.username,
      `🕒 ${user.username} finished a ${diffKey.toUpperCase()} run of ${verifiedScore} pts on weekend or outside allowed hours (7:50-14:10) — Run automatically hidden from leaderboard.`,
      {
        difficulty: diffKey,
        score: verifiedScore,
        danishTime: formatDanishTime(now),
        hidden: true
      }
    );
  }

  let newRunId = null;
  if (verifiedScore > 0 && withinWindow) {
    if (!db.runs) db.runs = { easy: [], medium: [], hard: [], extreme: [] };
    if (!Array.isArray(db.runs[diffKey])) db.runs[diffKey] = [];

    newRunId = crypto.randomBytes(8).toString('hex');
    // Append the verified in-window run; syncAndRebuildOverview() automatically prunes low/excess
    // runs while preserving Top 100 All-Time, active Weekly/Daily top runs, and every player's personal bests.
    db.runs[diffKey].push({
      id: newRunId,
      username: user.username,
      score: verifiedScore,
      hidden: false,
      createdAt: now
    });

    db.runs[diffKey].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
  }

  const skipOverview = verifiedScore <= 0 || !withinWindow;
  saveDatabase(false, {
    skipOverviewSync: skipOverview,
    onlyDiff: skipOverview ? null : diffKey,
    keepLeaderboardCache: verifiedScore <= 0 || !withinWindow,
    runsUnchanged: skipOverview,
    urgent: verifiedScore > 0 && withinWindow
  });
  return { isNewRecord, newRunId, previousBest, autoHidden, withinWindow };
}

/**
 * Allows the game owner (MeDonut) to directly update a player's records or skins via the `/database` manager
 * AND immediately syncs `db.runs[diff]` so the leaderboard reflects the new best score (whether raised, lowered, or set to 0)!
 */
function updatePlayerRecordsAdmin(username, newRecords, selectedSkin, selectedPipeSkin, newDuelElo = undefined, newDuelCoins = undefined) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users[uKey];
  if (!user) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }

  const now = Date.now();
  if (!user.records) user.records = { easy: 0, medium: 0, hard: 0, extreme: 0 };
  if (!user.recordTimestamps) user.recordTimestamps = { easy: 0, medium: 0, hard: 0, extreme: 0 };

  const changes = [];
  ['easy', 'medium', 'hard', 'extreme'].forEach(diff => {
    if (newRecords && newRecords[diff] !== undefined) {
      const val = Math.max(0, Math.floor(Number(newRecords[diff]) || 0));
      const oldVal = Number(user.records[diff]) || 0;
      user.records[diff] = val;
      if (user._lastSyncedRecords) user._lastSyncedRecords[diff] = val;
      if (val !== oldVal) {
        user.recordsVersion = (Number(user.recordsVersion) || 0) + 1;
        syncUserRunsToBestScore(user.username, diff, val, now);
        user.recordTimestamps[diff] = now;
        changes.push(`${diff.toUpperCase()}: ${oldVal} -> ${val}`);
      }
    }
  });

  if (newDuelElo !== undefined && newDuelElo !== null && newDuelElo !== '') {
    const cleanElo = Math.max(0, Math.floor(Number(newDuelElo) || 0));
    const oldElo = typeof user.duelElo === 'number' ? user.duelElo : 1000;
    user.duelElo = cleanElo;
    if (cleanElo !== oldElo) {
      changes.push(`DUEL ELO: ${oldElo} -> ${cleanElo}`);
    }
  }

  if (newDuelCoins !== undefined && newDuelCoins !== null && newDuelCoins !== '') {
    const cleanCoins = Math.max(0, Math.floor(Number(newDuelCoins) || 0));
    const oldCoins = Math.floor(Number(user.duelCoins) || 0);
    user.duelCoins = cleanCoins;
    if (cleanCoins !== oldCoins) {
      changes.push(`COINS: ${oldCoins} -> ${cleanCoins}`);
    }
  }

  if (typeof selectedSkin === 'string' && selectedSkin.trim()) {
    user.selectedSkin = selectedSkin.trim();
  }
  if (typeof selectedPipeSkin === 'string' && selectedPipeSkin.trim()) {
    user.selectedPipeSkin = selectedPipeSkin.trim();
  }

  // Validate that currently equipped skins are still unlocked after record updates
  if (user.selectedSkin && !isSkinUnlockedForUser(user.selectedSkin, user)) {
    user.selectedSkin = 'classic';
  }
  if (user.selectedPipeSkin && !isSkinUnlockedForUser(user.selectedPipeSkin, user)) {
    user.selectedPipeSkin = 'classic_pipe';
  }

  if (changes.length > 0) {
    user.lastNewBestAt = now;
    user.lastNewBestReadable = formatReadableTimestamp(now);
    user.lastNewBestText = `✏️ Records updated (${changes.join(', ')}) on ${formatReadableTimestamp(now)}`;
    logDatabaseEvent(
      'ADMIN_RECORD_UPDATE',
      user.username,
      `🛠️ Updated ${user.username}'s records & leaderboard: ${changes.join(', ')}`,
      { changes, records: { ...user.records } }
    );
  }

  saveDatabase();
  return db.playerRecordsOverview[user.username];
}

/**
 * Updates a specific run's score and/or leaderboard visibility (`hidden: true/false`) for any user.
 * Automatically recalculates the user's best score in that mode from their visible runs so leaderboard & profile stay in sync.
 */
function updateLeaderboardRunAdmin(difficulty, entryId, updates = {}) {
  if (!ALL_MODES.includes(difficulty)) {
    throw new Error('Invalid difficulty.');
  }
  const list = db.runs[difficulty] || [];
  const run = list.find(r => r && r.id === entryId);
  if (!run) {
    throw new Error('Run entry not found.');
  }

  const oldScore = run.score;
  const oldHidden = Boolean(run.hidden);
  const actionParts = [];

  if (updates.score !== undefined) {
    const newScore = Math.max(1, Math.floor(Number(updates.score) || 1));
    if (newScore !== oldScore) {
      run.score = newScore;
      run.adminOverride = true;
      actionParts.push(`score ${oldScore} -> ${newScore} pts`);
    }
  }

  if (updates.hidden !== undefined) {
    const newHidden = Boolean(updates.hidden);
    run.hidden = newHidden;
    run.adminOverride = true;
    if (newHidden !== oldHidden) {
      actionParts.push(newHidden ? 'visibility OFF (hidden from leaderboard)' : 'visibility ON (shown on leaderboard)');
    }
  }

  // Sync user's personal best in this difficulty to their highest visible run
  const newBest = recalculateUserBestFromVisibleRuns(run.username, difficulty);

  if (actionParts.length > 0) {
    logDatabaseEvent(
      'ADMIN_EDIT_RUN',
      run.username,
      `🛠️ Edited ${run.username}'s ${difficulty.toUpperCase()} run (${actionParts.join(', ')}) • Visible Best: ${newBest} pts`,
      { difficulty, entryId, oldScore, newScore: run.score, hidden: run.hidden, newBest }
    );
  }

  saveDatabase();
  return { run, newBest };
}

/**
 * Adds a new run for any user in a given difficulty mode.
 */
function addLeaderboardRunAdmin(username, difficulty, score, hidden = false) {
  if (!ALL_MODES.includes(difficulty)) {
    throw new Error('Invalid difficulty.');
  }
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users[uKey];
  const canonicalUsername = user ? user.username : cleanName;
  if (!canonicalUsername) {
    throw new Error('Username is required.');
  }
  const cleanScore = Math.max(1, Math.floor(Number(score) || 0));
  const now = Date.now();
  const cleanHidden = Boolean(hidden);

  if (!db.runs[difficulty]) db.runs[difficulty] = [];

  const newRun = {
    id: crypto.randomBytes(8).toString('hex'),
    username: canonicalUsername,
    score: cleanScore,
    hidden: cleanHidden,
    adminOverride: true,
    createdAt: now
  };
  db.runs[difficulty].push(newRun);
  db.runs[difficulty].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });

  if (user) {
    recalculateUserBestFromVisibleRuns(user.username, difficulty);
  }

  logDatabaseEvent(
    'ADMIN_ADD_RUN',
    canonicalUsername,
    `➕ Added ${difficulty.toUpperCase()} run of ${cleanScore} pts for ${canonicalUsername} (${cleanHidden ? 'Hidden' : 'Visible'})`,
    { difficulty, run: newRun }
  );
  saveDatabase();
  return newRun;
}

/**
 * Toggles visibility (`hidden: true/false`) on all runs for a specific user (either in one mode or all modes).
 */
function toggleUserRunsVisibilityAdmin(username, difficulty, hidden) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uLower = cleanName.toLowerCase();
  if (!uLower) throw new Error('Username is required.');

  const targetModes = (difficulty && ALL_MODES.includes(difficulty))
    ? [difficulty]
    : ALL_MODES;
  const makeHidden = Boolean(hidden);
  let count = 0;

  targetModes.forEach(diff => {
    const list = db.runs[diff] || [];
    list.forEach(r => {
      if (r && r.username && r.username.toLowerCase() === uLower) {
        r.hidden = makeHidden;
        r.adminOverride = true;
        count++;
      }
    });
    recalculateUserBestFromVisibleRuns(cleanName, diff);
  });

  logDatabaseEvent(
    'ADMIN_VISIBILITY_BULK',
    cleanName,
    `${makeHidden ? '🚫 Hid' : '👁️ Unhid'} ${count} run(s) for ${cleanName} (${targetModes.join(', ').toUpperCase()})`,
    { username: cleanName, modes: targetModes, hidden: makeHidden, affectedRuns: count }
  );
  saveDatabase();
  return { affectedRuns: count, hidden: makeHidden };
}

let cachedAllRunsAdmin = null;
const runAdminMetaWeakCache = new WeakMap();

/**
 * Returns all runs across Easy, Medium, Hard & Extreme (including hidden runs) with cached formatted timestamps & visible rank.
 */
function getAllRunsAdmin() {
  if (cachedAllRunsAdmin) return cachedAllRunsAdmin;
  const result = { easy: [], medium: [], hard: [], extreme: [] };
  ALL_MODES.forEach(diff => {
    const list = (db.runs && Array.isArray(db.runs[diff])) ? db.runs[diff] : [];
    let visibleRankCounter = 0;
    const sorted = list.slice().sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    const out = new Array(sorted.length);
    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i];
      const ts = r.createdAt || 0;
      let meta = runAdminMetaWeakCache.get(r);
      if (!meta || meta.ts !== ts) {
        meta = {
          ts,
          isOffHours: !isWithinDanishWindow(ts),
          danishTime: formatDanishTime(ts),
          readableTime: formatReadableTimestamp(ts)
        };
        runAdminMetaWeakCache.set(r, meta);
      }
      const isHidden = r.adminOverride ? Boolean(r.hidden) : (Boolean(r.hidden) || meta.isOffHours);
      if (!isHidden) visibleRankCounter++;
      out[i] = {
        id: r.id,
        username: r.username,
        score: r.score,
        hidden: isHidden,
        isOffHours: meta.isOffHours,
        danishTime: meta.danishTime,
        visibleRank: isHidden ? null : visibleRankCounter,
        createdAt: ts,
        readableTime: meta.readableTime
      };
    }
    result[diff] = out;
  });
  cachedAllRunsAdmin = result;
  return result;
}

/**
 * Deletes a specific leaderboard run entry by ID and recalculates the player's best if needed
 */
function deleteLeaderboardEntryAdmin(difficulty, entryId) {
  if (!ALL_MODES.includes(difficulty)) {
    throw new Error('Invalid difficulty.');
  }
  const list = db.runs[difficulty] || [];
  const idx = list.findIndex(r => r.id === entryId);
  if (idx === -1) {
    throw new Error('Leaderboard entry not found.');
  }
  const removed = list.splice(idx, 1)[0];

  // Recalculate that player's highest remaining visible score in this mode
  recalculateUserBestFromVisibleRuns(removed.username, difficulty);

  logDatabaseEvent(
    'ADMIN_DELETE_RUN',
    removed.username,
    `🗑️ Removed ${removed.username}'s ${difficulty.toUpperCase()} score of ${removed.score} pts from the database`,
    { difficulty, removed }
  );
  saveDatabase();
  return removed;
}

/**
 * Allows MeDonut Admin to grant skins, lock/ban skins for a player, or change their equipped skin.
 * Equipping a skin does NOT add it to `grantedSkins`!
 */
function adminUpdateUserSkins(username, options = {}) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) {
    throw new Error(`Player "${username}" does not exist in database.`);
  }

  if (!user.grantedSkins) user.grantedSkins = [];
  if (!user.adminLockedSkins) user.adminLockedSkins = [];
  if (!Array.isArray(user.unlockedBackgrounds)) user.unlockedBackgrounds = [];
  if (!user.selectedBackground) user.selectedBackground = 'bg_classic';

  const {
    grantSkinId,
    revokeSkinId,
    lockSkinId,
    unlockSkinId,
    selectedSkin,
    selectedPipeSkin,
    selectedBackground,
    clearCustomImage,
    clearCustomVideo,
    clearCustomDrawing,
    revokeAllGranted,
    unlockAllLocked
  } = options;
  let changed = false;
  const actionLog = [];

  if (grantSkinId) {
    const skinId = String(grantSkinId).trim();
    if (!isSkinNaturallyUnlockedForUser(skinId, user) && !user.grantedSkins.includes(skinId)) {
      user.grantedSkins.push(skinId);
    }
    if (BACKGROUND_SKIN_IDS.has(skinId) && skinId !== 'bg_classic' && !user.unlockedBackgrounds.includes(skinId)) {
      user.unlockedBackgrounds.push(skinId);
    }
    user.adminLockedSkins = user.adminLockedSkins.filter(id => id !== skinId);
    actionLog.push(`Granted skin "${skinId}"`);
    changed = true;
  }

  if (revokeSkinId) {
    const skinId = String(revokeSkinId).trim();
    user.grantedSkins = user.grantedSkins.filter(id => id !== skinId);
    if (BACKGROUND_SKIN_IDS.has(skinId)) {
      user.unlockedBackgrounds = user.unlockedBackgrounds.filter(id => id !== skinId);
      if (user.selectedBackground === skinId) user.selectedBackground = 'bg_classic';
    }
    if (user.selectedSkin === skinId && !isSkinNaturallyUnlockedForUser(skinId, user)) {
      user.selectedSkin = 'classic';
    }
    if (user.selectedPipeSkin === skinId && !isSkinNaturallyUnlockedForUser(skinId, user)) {
      user.selectedPipeSkin = 'classic_pipe';
    }
    actionLog.push(`Revoked skin "${skinId}"`);
    changed = true;
  }

  if (lockSkinId) {
    const skinId = String(lockSkinId).trim();
    if (!user.adminLockedSkins.includes(skinId)) {
      user.adminLockedSkins.push(skinId);
    }
    user.grantedSkins = user.grantedSkins.filter(id => id !== skinId);
    if (BACKGROUND_SKIN_IDS.has(skinId)) {
      user.unlockedBackgrounds = user.unlockedBackgrounds.filter(id => id !== skinId);
      if (user.selectedBackground === skinId) user.selectedBackground = 'bg_classic';
    }
    if (user.selectedSkin === skinId) user.selectedSkin = 'classic';
    if (user.selectedPipeSkin === skinId) user.selectedPipeSkin = 'classic_pipe';
    actionLog.push(`Admin-locked skin "${skinId}" (player cannot unlock)`);
    changed = true;
  }

  if (unlockSkinId) {
    const skinId = String(unlockSkinId).trim();
    user.adminLockedSkins = user.adminLockedSkins.filter(id => id !== skinId);
    actionLog.push(`Removed admin-lock on skin "${skinId}"`);
    changed = true;
  }

  if (revokeAllGranted) {
    if (user.grantedSkins.length > 0) {
      for (const sid of user.grantedSkins) {
        if (BACKGROUND_SKIN_IDS.has(sid)) {
          user.unlockedBackgrounds = user.unlockedBackgrounds.filter(id => id !== sid);
          if (user.selectedBackground === sid) user.selectedBackground = 'bg_classic';
        }
        if (user.selectedSkin === sid && !isSkinNaturallyUnlockedForUser(sid, user)) user.selectedSkin = 'classic';
        if (user.selectedPipeSkin === sid && !isSkinNaturallyUnlockedForUser(sid, user)) user.selectedPipeSkin = 'classic_pipe';
      }
      user.grantedSkins = [];
      actionLog.push('Cleared all admin-granted skins');
      changed = true;
    }
  }

  if (unlockAllLocked) {
    if (user.adminLockedSkins.length > 0) {
      user.adminLockedSkins = [];
      actionLog.push('Removed all admin-locks');
      changed = true;
    }
  }

  const assertOwnedForEquip = (skinId, categoryLabel) => {
    if (!skinId || skinId === 'classic' || skinId === 'classic_pipe' || skinId === 'bg_classic') return;
    if (!isSkinUnlockedForUser(skinId, user)) {
      throw new Error(`Cannot equip "${skinId}" — ${user.username} does not own this ${categoryLabel} skin! Grant it first.`);
    }
  };

  if (typeof selectedSkin === 'string' && selectedSkin.trim()) {
    const birdId = selectedSkin.trim();
    assertOwnedForEquip(birdId, 'bird');
    user.selectedSkin = birdId;
    user.grantedSkins = user.grantedSkins.filter(id => id && id !== 'classic' && id !== 'classic_pipe' && id !== 'bg_classic' && !isSkinNaturallyUnlockedForUser(id, user));
    actionLog.push(`Set bird skin to "${user.selectedSkin}"`);
    changed = true;
  }

  if (typeof selectedPipeSkin === 'string' && selectedPipeSkin.trim()) {
    const pipeId = selectedPipeSkin.trim();
    assertOwnedForEquip(pipeId, 'pipe');
    user.selectedPipeSkin = pipeId;
    user.grantedSkins = user.grantedSkins.filter(id => id && id !== 'classic' && id !== 'classic_pipe' && id !== 'bg_classic' && !isSkinNaturallyUnlockedForUser(id, user));
    actionLog.push(`Set pipe skin to "${user.selectedPipeSkin}"`);
    changed = true;
  }

  if (typeof selectedBackground === 'string' && selectedBackground.trim()) {
    const bgId = selectedBackground.trim();
    if (BACKGROUND_SKIN_IDS.has(bgId) || bgId === 'bg_classic') {
      assertOwnedForEquip(bgId, 'background');
      user.selectedBackground = bgId;
      actionLog.push(`Set background skin to "${bgId}"`);
      changed = true;
    }
  }

  if (clearCustomImage) {
    user.customBackgroundImage = null;
    user.customBgUpdatedAt = Date.now();
    if (user.selectedBackground === 'bg_custom_image') user.selectedBackground = 'bg_classic';
    actionLog.push('Cleared uploaded custom picture');
    changed = true;
  }

  if (clearCustomVideo) {
    user.customBackgroundVideo = null;
    user.customBgUpdatedAt = Date.now();
    if (user.selectedBackground === 'bg_custom_video') user.selectedBackground = 'bg_classic';
    actionLog.push('Cleared uploaded custom video');
    changed = true;
  }

  if (clearCustomDrawing) {
    user.customBackgroundDrawing = null;
    user.customBgUpdatedAt = Date.now();
    if (user.selectedBackground === 'bg_custom_draw') user.selectedBackground = 'bg_classic';
    actionLog.push('Cleared custom drawn background');
    changed = true;
  }

  if (changed) {
    user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;
    syncAndRebuildOverview();
    logDatabaseEvent(
      'ADMIN_SKIN_CHANGE',
      user.username,
      `👑 MeDonut updated skins for ${user.username}: ${actionLog.join(', ')}`,
      { options }
    );
    saveDatabase();
  }

  return {
    success: true,
    username: user.username,
    grantedSkins: user.grantedSkins,
    adminLockedSkins: user.adminLockedSkins,
    unlockedBackgrounds: user.unlockedBackgrounds,
    selectedSkin: user.selectedSkin,
    selectedPipeSkin: user.selectedPipeSkin,
    selectedBackground: user.selectedBackground,
    cosmeticsVersion: Number(user.cosmeticsVersion) || 0,
    hasCustomImage: Boolean(user.customBackgroundImage),
    hasCustomVideo: Boolean(user.customBackgroundVideo && Array.isArray(user.customBackgroundVideo.frames) && user.customBackgroundVideo.frames.length > 0),
    hasCustomDrawing: Boolean(user.customBackgroundDrawing),
    user
  };
}

/**
 * Retrieves the latest chat messages up to `limit` (default 60),
 * optionally filtering for messages created after `sinceTimestamp`.
 */
function getChatMessages(limit = 60, sinceTimestamp = 0) {
  if (!Array.isArray(db.chatMessages)) db.chatMessages = [];
  const since = Number(sinceTimestamp) || 0;
  let list = db.chatMessages;
  if (since > 0) {
    list = list.filter(m => m && m.timestampMs > since);
  }
  const max = Math.max(1, Math.min(Number(limit) || 60, 150));
  return list.slice(-max);
}

/**
 * Appends a new chat message or system announcement to `db.chatMessages`.
 * Automatically manages timestamps, ID, Danish time format, and caps storage at 200 items.
 */
function addChatMessage({ type = 'user', subtype = null, tagLabel = null, leaderboardType = null, username = 'Player', usernameKey = '', isMeDonut = false, avatar = '🐤', text = '', replyTo = null, timestampMs = null }) {
  if (!Array.isArray(db.chatMessages)) db.chatMessages = [];

  const now = Number(timestampMs) || Date.now();
  const timeStr = formatDanishTime(now) || 'Just now';

  const message = {
    id: crypto.randomBytes(6).toString('hex'),
    type: type === 'system' ? 'system' : 'user',
    subtype: subtype || null,
    tagLabel: tagLabel ? String(tagLabel).slice(0, 50) : null,
    leaderboardType: leaderboardType ? String(leaderboardType).slice(0, 30) : null,
    username: String(username || 'Player').slice(0, 32),
    usernameKey: String(usernameKey || '').toLowerCase(),
    isMeDonut: Boolean(isMeDonut),
    avatar: String(avatar || '🐤'),
    text: String(text || '').slice(0, 500),
    replyTo: (replyTo && typeof replyTo === 'object' && replyTo.username) ? {
      id: String(replyTo.id || ''),
      username: String(replyTo.username || '').slice(0, 32),
      snippet: String(replyTo.snippet || '').slice(0, 60)
    } : null,
    timestampMs: now,
    timeStr
  };

  db.chatMessages.push(message);
  if (db.chatMessages.length > DB_RETENTION_LIMITS.maxChatMessages) {
    db.chatMessages = db.chatMessages.slice(-DB_RETENTION_LIMITS.maxChatMessages);
  }

  saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true, deferred: true });
  return message;
}

/**
 * Calculates Ranked Duel Elo changes using the competitive Elo formula.
 * Winning against a higher-Elo opponent (upset win, e.g. 950 beating 1200)
 * yields a large reward (~+40 to +55 Elo) and deducts strongly from the higher-rated loser.
 * Beating a much lower-rated opponent yields small expected Elo (+2 to +10).
 */
function calculateDuelEloUpdate(eloA, eloB, pointsA, pointsB, details = {}) {
  const rA = (typeof eloA === 'number' && !Number.isNaN(eloA)) ? eloA : 1000;
  const rB = (typeof eloB === 'number' && !Number.isNaN(eloB)) ? eloB : 1000;
  const K = 44;

  const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
  const expectedB = 1 - expectedA;

  const forcedWinner = details && (details.forcedWinner === 'a' || details.forcedWinner === 'b')
    ? details.forcedWinner
    : null;

  let actualA = 0.5;
  let actualB = 0.5;
  if (forcedWinner === 'a' || (!forcedWinner && pointsA > pointsB)) {
    actualA = 1;
    actualB = 0;
  } else if (forcedWinner === 'b' || (!forcedWinner && pointsB > pointsA)) {
    actualA = 0;
    actualB = 1;
  }

  let deltaA = 0;
  let deltaB = 0;

  if (actualA === 1) {
    const gap = Math.max(0, rB - rA);
    const isUpset = rA < rB;
    const effectiveK = isUpset ? (K + Math.min(20, Math.round(gap * 0.04))) : K;
    const rawGain = Math.round(effectiveK * (1 - expectedA));
    deltaA = isUpset ? Math.max(22, rawGain) : Math.max(2, rawGain);
    const lossBuffer = deltaA >= 16 ? 2 : 1;
    deltaB = -Math.max(2, deltaA - lossBuffer);
  } else if (actualB === 1) {
    const gap = Math.max(0, rA - rB);
    const isUpset = rB < rA;
    const effectiveK = isUpset ? (K + Math.min(20, Math.round(gap * 0.04))) : K;
    const rawGain = Math.round(effectiveK * (1 - expectedB));
    deltaB = isUpset ? Math.max(22, rawGain) : Math.max(2, rawGain);
    const lossBuffer = deltaB >= 16 ? 2 : 1;
    deltaA = -Math.max(2, deltaB - lossBuffer);
  } else {
    deltaA = Math.round(K * (0.5 - expectedA));
    deltaB = Math.round(K * (0.5 - expectedB));
    if (deltaA > 0) deltaB = -deltaA;
    else if (deltaB > 0) deltaA = -deltaB;
  }

  const newEloA = Math.max(100, rA + deltaA);
  const newEloB = Math.max(100, rB + deltaB);

  return {
    oldEloA: rA,
    oldEloB: rB,
    newEloA,
    newEloB,
    deltaA: newEloA - rA,
    deltaB: newEloB - rB
  };
}

/**
 * Records the final outcome of a 3-round Ranked Duel in the database and updates both players' Elo.
 */
function recordDuelMatchResult(usernameA, usernameB, pointsA, pointsB, details = {}) {
  if (!db.users) db.users = {};
  if (!Array.isArray(db.duelMatchHighScores)) db.duelMatchHighScores = [];
  const keyA = String(usernameA || '').toLowerCase();
  const keyB = String(usernameB || '').toLowerCase();
  const userA = db.users[keyA];
  const userB = db.users[keyB];

  const eloA = (userA && typeof userA.duelElo === 'number') ? userA.duelElo : 1000;
  const eloB = (userB && typeof userB.duelElo === 'number') ? userB.duelElo : 1000;

  if (details && details.isFriendly) {
    return {
      oldEloA: eloA,
      newEloA: eloA,
      deltaA: 0,
      oldEloB: eloB,
      newEloB: eloB,
      deltaB: 0,
      coinsEarnedA: 0,
      coinsEarnedB: 0,
      newCoinsA: userA ? Math.round(Number(userA.duelCoins) || 0) : 0,
      newCoinsB: userB ? Math.round(Number(userB.duelCoins) || 0) : 0
    };
  }

  const forcedWinner = (details && (details.forcedWinner === 'a' || details.forcedWinner === 'b')) ? details.forcedWinner : null;
  const isForfeit = Boolean(details && details.forfeit && forcedWinner);
  const eloRes = calculateDuelEloUpdate(eloA, eloB, pointsA, pointsB, { forcedWinner });

  const safePointsA = Math.max(0, Math.round(Number(pointsA) || 0));
  const safePointsB = Math.max(0, Math.round(Number(pointsB) || 0));
  const winnerSide = forcedWinner || (safePointsA > safePointsB ? 'a' : (safePointsB > safePointsA ? 'b' : 'draw'));
  let coinsA = safePointsA;
  let coinsB = safePointsB;
  if (winnerSide === 'a') {
    coinsA = isForfeit ? Math.max(10, Math.round(safePointsA * 2.0)) : Math.round(safePointsA * 2.0);
    coinsB = isForfeit ? 0 : Math.round(safePointsB * 0.8);
  } else if (winnerSide === 'b') {
    coinsA = isForfeit ? 0 : Math.round(safePointsA * 0.8);
    coinsB = isForfeit ? Math.max(10, Math.round(safePointsB * 2.0)) : Math.round(safePointsB * 2.0);
  }

  const now = Date.now();
  const recordUserMatchHighScore = (userObj, pts, roundsObj, oppName) => {
    if (!userObj || pts <= 0) return;
    const rE = (roundsObj && roundsObj.easy) || {};
    const rM = (roundsObj && roundsObj.medium) || {};
    const rH = (roundsObj && roundsObj.hard) || {};
    const rX = (roundsObj && roundsObj.extreme) || {};
    const entry = {
      id: crypto.randomBytes(6).toString('hex'),
      username: userObj.username,
      points: pts,
      easyRaw: Number(rE.rawScore) || 0,
      mediumRaw: Number(rM.rawScore) || 0,
      hardRaw: Number(rH.rawScore) || 0,
      extremeRaw: Number(rX.rawScore) || 0,
      easyPts: Number(rE.weightedScore) || 0,
      mediumPts: Number(rM.weightedScore) || 0,
      hardPts: Number(rH.weightedScore) || 0,
      extremePts: Number(rX.weightedScore) || 0,
      opponent: String(oppName || ''),
      createdAt: now
    };
    db.duelMatchHighScores.push(entry);
    if (pts > (Number(userObj.duelBestMatchPoints) || 0)) {
      userObj.duelBestMatchPoints = pts;
      userObj.duelBestMatchBreakdown = {
        easyRaw: entry.easyRaw,
        mediumRaw: entry.mediumRaw,
        hardRaw: entry.hardRaw,
        extremeRaw: entry.extremeRaw,
        easyPts: entry.easyPts,
        mediumPts: entry.mediumPts,
        hardPts: entry.hardPts,
        extremePts: entry.extremePts,
        opponent: entry.opponent,
        achievedAt: now
      };
    }
  };

  if (userA && keyA !== keyB) {
    userA.duelElo = eloRes.newEloA;
    userA.duelMatches = (userA.duelMatches || 0) + 1;
    userA.duelCoins = Math.max(0, Math.round(Number(userA.duelCoins) || 0) + coinsA);
    if (winnerSide === 'a') userA.duelWins = (userA.duelWins || 0) + 1;
    else if (winnerSide === 'b') userA.duelLosses = (userA.duelLosses || 0) + 1;
    else userA.duelDraws = (userA.duelDraws || 0) + 1;
    recordUserMatchHighScore(userA, safePointsA, details.roundsA, usernameB);
  }

  if (userB && keyA !== keyB) {
    userB.duelElo = eloRes.newEloB;
    userB.duelMatches = (userB.duelMatches || 0) + 1;
    userB.duelCoins = Math.max(0, Math.round(Number(userB.duelCoins) || 0) + coinsB);
    if (winnerSide === 'b') userB.duelWins = (userB.duelWins || 0) + 1;
    else if (winnerSide === 'a') userB.duelLosses = (userB.duelLosses || 0) + 1;
    else userB.duelDraws = (userB.duelDraws || 0) + 1;
    recordUserMatchHighScore(userB, safePointsB, details.roundsB, usernameA);
  }

  db.duelMatchHighScores = db.duelMatchHighScores
    .filter(e => e && e.username && Number(e.points) > 0)
    .sort((a, b) => (b.points - a.points) || ((a.createdAt || 0) - (b.createdAt || 0)))
    .slice(0, DB_RETENTION_LIMITS.maxDuelHighScores);

  if (!Array.isArray(db.duelMatchHistory)) db.duelMatchHistory = [];
  if (keyA !== keyB && (userA || userB)) {
    const normRounds = (roundsObj) => {
      const rE = (roundsObj && roundsObj.easy) || {};
      const rM = (roundsObj && roundsObj.medium) || {};
      const rH = (roundsObj && roundsObj.hard) || {};
      const rX = (roundsObj && roundsObj.extreme) || {};
      const eRaw = Math.max(0, Math.floor(Number(rE.rawScore) || 0));
      const mRaw = Math.max(0, Math.floor(Number(rM.rawScore) || 0));
      const hRaw = Math.max(0, Math.floor(Number(rH.rawScore) || 0));
      const xRaw = Math.max(0, Math.floor(Number(rX.rawScore) || 0));
      return {
        easy: { raw: eRaw, pts: Number(rE.weightedScore) || eRaw },
        medium: { raw: mRaw, pts: Number(rM.weightedScore) || (mRaw * 2) },
        hard: { raw: hRaw, pts: Number(rH.weightedScore) || (hRaw * 3) },
        extreme: { raw: xRaw, pts: Number(rX.weightedScore) || (xRaw * 10) }
      };
    };
    const dispA = userA ? userA.username : String(usernameA || 'Player 1');
    const dispB = userB ? userB.username : String(usernameB || 'Player 2');
    const isDrawMatch = winnerSide === 'draw';
    const winnerName = isDrawMatch ? null : (winnerSide === 'a' ? dispA : dispB);
    db.duelMatchHistory.unshift({
      id: 'dm_' + crypto.randomBytes(6).toString('hex'),
      createdAt: now,
      readableAt: formatReadableTimestamp(now),
      isDraw: isDrawMatch,
      forfeit: isForfeit,
      winnerUsername: winnerName,
      playerA: {
        username: dispA,
        oldElo: eloRes.oldEloA,
        newElo: eloRes.newEloA,
        eloDelta: eloRes.deltaA,
        coinsEarned: coinsA,
        totalPoints: safePointsA,
        rounds: normRounds(details.roundsA)
      },
      playerB: {
        username: dispB,
        oldElo: eloRes.oldEloB,
        newElo: eloRes.newEloB,
        eloDelta: eloRes.deltaB,
        coinsEarned: coinsB,
        totalPoints: safePointsB,
        rounds: normRounds(details.roundsB)
      }
    });
    if (db.duelMatchHistory.length > DB_RETENTION_LIMITS.maxDuelMatchHistory) {
      db.duelMatchHistory = db.duelMatchHistory.slice(0, DB_RETENTION_LIMITS.maxDuelMatchHistory);
    }
  }

  saveDatabase(false);
  return {
    ...eloRes,
    coinsEarnedA: coinsA,
    coinsEarnedB: coinsB,
    newCoinsA: userA ? Math.round(userA.duelCoins || 0) : coinsA,
    newCoinsB: userB ? Math.round(userB.duelCoins || 0) : coinsB
  };
}

/**
 * Splits a 2v2 team's match ELO pool across teammates so their integer deltas ALWAYS sum
 * to exactly `totalDelta`:
 * - `proportional` (winning team): splits winning ELO by each player's share of team points.
 * - `inverse` (losing team): teammate who scored fewer points takes the larger share of the ELO loss.
 * - `even` (draw or 0-0 forfeit): splits evenly across teammates.
 */
function splitDuel2v2TeamElo(members, totalDelta, mode = 'proportional') {
  const out = new Map();
  if (!Array.isArray(members) || members.length === 0) return out;
  if (members.length === 1) {
    out.set(members[0].slotId, { delta: totalDelta, contributionPct: 100 });
    return out;
  }

  const sign = totalDelta < 0 ? -1 : 1;
  const absTotal = Math.abs(Math.round(Number(totalDelta) || 0));
  const totalPts = members.reduce((s, m) => s + Math.max(0, Number(m && m.points) || 0), 0);

  let weights;
  if (mode === 'even' || totalPts <= 0) {
    weights = members.map(() => 1 / members.length);
  } else if (mode === 'inverse') {
    const shares = members.map(m => Math.max(0, Number(m && m.points) || 0) / totalPts);
    const inv = shares.map(s => Math.max(0, 1 - s));
    const invSum = inv.reduce((a, b) => a + b, 0);
    weights = invSum > 0 ? inv.map(v => v / invSum) : members.map(() => 1 / members.length);
  } else {
    weights = members.map(m => Math.max(0, Number(m && m.points) || 0) / totalPts);
  }

  const exact = weights.map((w, i) => {
    const val = absTotal * w;
    const floored = Math.floor(val);
    const pts = Math.max(0, Number(members[i] && members[i].points) || 0);
    const contributionPct = totalPts > 0
      ? Math.round((pts / totalPts) * 100)
      : Math.round(100 / members.length);
    return { idx: i, slotId: members[i].slotId, floored, rem: val - floored, pts, contributionPct };
  });

  const remaining = absTotal - exact.reduce((s, x) => s + x.floored, 0);
  const order = [...exact].sort((a, b) => {
    if (Math.abs(b.rem - a.rem) > 1e-9) return b.rem - a.rem;
    return mode === 'inverse' ? (a.pts - b.pts) : (b.pts - a.pts);
  });
  for (let k = 0; k < remaining; k++) {
    order[k % order.length].floored += 1;
  }

  for (const item of exact) {
    out.set(item.slotId, {
      delta: item.floored === 0 ? 0 : (sign * item.floored),
      contributionPct: item.contributionPct
    });
  }
  return out;
}

/**
 * Records the final outcome of a 2v2 Ranked Duel in the database using the EXACT same
 * `calculateDuelEloUpdate` formula as 1v1 duels (stored in separate `duel2v2Elo`, starting at 1000).
 * - Coins: each player strictly earns coins based ONLY on their own points (Win: 2.0x, Draw: 1.0x, Loss: 0.8x).
 * - ELO: computes the team-vs-team match ELO pool via `calculateDuelEloUpdate(avgEloA, avgEloB, ...)` and
 *   splits the winning team's ELO proportionally by each teammate's points (and losing team inversely).
 */
function recordDuel2v2MatchResult(teamAPlayers, teamBPlayers, teamPointsA, teamPointsB, details = {}) {
  if (!db.users) db.users = {};
  if (!Array.isArray(db.duelMatchHighScores)) db.duelMatchHighScores = [];

  const listA = Array.isArray(teamAPlayers) ? teamAPlayers : [];
  const listB = Array.isArray(teamBPlayers) ? teamBPlayers : [];

  const resolvePlayerEntry = (p, side) => {
    const rawName = String((p && p.username) || 'Pilot');
    const uKey = String((p && p.usernameKey) || rawName).toLowerCase();
    const isBot = Boolean(p && p.isBot);
    const userObj = (!isBot && db.users[uKey]) ? db.users[uKey] : null;
    const oldElo = (userObj && typeof userObj.duel2v2Elo === 'number' && !Number.isNaN(userObj.duel2v2Elo))
      ? userObj.duel2v2Elo
      : ((p && typeof p.elo === 'number' && !Number.isNaN(p.elo)) ? p.elo : 1000);
    return {
      slotId: p && p.slotId ? p.slotId : `${side}_${uKey}`,
      side,
      username: userObj ? userObj.username : rawName,
      usernameKey: uKey,
      isBot,
      userObj,
      oldElo,
      points: Math.max(0, Math.round(Number(p && p.points) || 0)),
      rounds: (p && p.rounds) || null
    };
  };

  const resolvedA = listA.map(p => resolvePlayerEntry(p, 'a'));
  const resolvedB = listB.map(p => resolvePlayerEntry(p, 'b'));
  const allResolved = [...resolvedA, ...resolvedB];

  const avgEloA = resolvedA.length > 0
    ? Math.round(resolvedA.reduce((s, p) => s + p.oldElo, 0) / resolvedA.length)
    : 1000;
  const avgEloB = resolvedB.length > 0
    ? Math.round(resolvedB.reduce((s, p) => s + p.oldElo, 0) / resolvedB.length)
    : 1000;

  if (details && details.isFriendly) {
    const sumA = resolvedA.reduce((s, p) => s + p.points, 0);
    const sumB = resolvedB.reduce((s, p) => s + p.points, 0);
    const bySlot = {};
    for (const p of allResolved) {
      const tSum = p.side === 'a' ? sumA : sumB;
      const tLen = p.side === 'a' ? resolvedA.length : resolvedB.length;
      const contributionPct = tSum > 0 ? Math.round((p.points / tSum) * 100) : Math.round(100 / Math.max(1, tLen));
      bySlot[p.slotId] = {
        slotId: p.slotId,
        username: p.username,
        side: p.side,
        oldElo: p.oldElo,
        newElo: p.oldElo,
        delta: 0,
        contributionPct,
        coinsEarned: 0,
        newCoins: p.userObj ? Math.round(Number(p.userObj.duelCoins) || 0) : 0
      };
    }
    return {
      avgEloA,
      avgEloB,
      teamEloDeltaA: 0,
      teamEloDeltaB: 0,
      winnerTeam: (Number(teamPointsA) || 0) > (Number(teamPointsB) || 0)
        ? 'a'
        : ((Number(teamPointsB) || 0) > (Number(teamPointsA) || 0) ? 'b' : 'draw'),
      bySlot
    };
  }

  const forcedWinner = (details && (details.forcedWinner === 'a' || details.forcedWinner === 'b'))
    ? details.forcedWinner
    : null;
  const isForfeit = Boolean(details && details.forfeit && forcedWinner);
  const safeTeamPointsA = Math.max(0, Math.round(Number(teamPointsA) || 0));
  const safeTeamPointsB = Math.max(0, Math.round(Number(teamPointsB) || 0));
  const winnerTeam = forcedWinner || (safeTeamPointsA > safeTeamPointsB ? 'a' : (safeTeamPointsB > safeTeamPointsA ? 'b' : 'draw'));

  // Compute the single-match team-vs-team ELO pool using the EXACT same 1v1 ELO formula
  const teamEloRes = calculateDuelEloUpdate(avgEloA, avgEloB, safeTeamPointsA, safeTeamPointsB, { forcedWinner });
  const teamEloDeltaA = teamEloRes.deltaA;
  const teamEloDeltaB = teamEloRes.deltaB;

  const modeA = winnerTeam === 'a' ? 'proportional' : (winnerTeam === 'b' ? 'inverse' : 'even');
  const modeB = winnerTeam === 'b' ? 'proportional' : (winnerTeam === 'a' ? 'inverse' : 'even');
  const splitA = splitDuel2v2TeamElo(resolvedA, teamEloDeltaA, modeA);
  const splitB = splitDuel2v2TeamElo(resolvedB, teamEloDeltaB, modeB);

  const now = Date.now();
  const teamANames = resolvedA.map(p => p.username).join(' & ') || 'Team A';
  const teamBNames = resolvedB.map(p => p.username).join(' & ') || 'Team B';
  const updatedUserKeys = new Set();
  const bySlot = {};

  const normRounds = (roundsObj) => {
    const rE = (roundsObj && roundsObj.easy) || {};
    const rM = (roundsObj && roundsObj.medium) || {};
    const rH = (roundsObj && roundsObj.hard) || {};
    const rX = (roundsObj && roundsObj.extreme) || {};
    const eRaw = Math.max(0, Math.floor(Number(rE.rawScore) || 0));
    const mRaw = Math.max(0, Math.floor(Number(rM.rawScore) || 0));
    const hRaw = Math.max(0, Math.floor(Number(rH.rawScore) || 0));
    const xRaw = Math.max(0, Math.floor(Number(rX.rawScore) || 0));
    return {
      easy: { raw: eRaw, pts: Number(rE.weightedScore) || eRaw },
      medium: { raw: mRaw, pts: Number(rM.weightedScore) || (mRaw * 2) },
      hard: { raw: hRaw, pts: Number(rH.weightedScore) || (hRaw * 3) },
      extreme: { raw: xRaw, pts: Number(rX.weightedScore) || (xRaw * 10) }
    };
  };

  const winningTeamPts = winnerTeam === 'a' ? safeTeamPointsA : (winnerTeam === 'b' ? safeTeamPointsB : 0);

  for (const p of allResolved) {
    const splitMap = p.side === 'a' ? splitA : splitB;
    const alloc = splitMap.get(p.slotId) || { delta: 0, contributionPct: 50 };
    const newElo = Math.max(100, p.oldElo + alloc.delta);
    const delta = newElo - p.oldElo;

    const didWin = winnerTeam === p.side;
    const didLose = winnerTeam !== 'draw' && winnerTeam !== p.side;
    // Strictly award coins based ONLY on each player's own points (Win: 2.0x, Draw: 1.0x, Loss: 0.8x)
    let coinsEarned = Math.round(p.points * 1.0);
    if (didWin) {
      coinsEarned = (isForfeit && winningTeamPts === 0) ? 10 : Math.round(p.points * 2.0);
    } else if (didLose) {
      coinsEarned = isForfeit ? 0 : Math.round(p.points * 0.8);
    }

    if (p.userObj && !updatedUserKeys.has(p.usernameKey)) {
      updatedUserKeys.add(p.usernameKey);
      p.userObj.duel2v2Elo = newElo;
      p.userObj.duel2v2Matches = (p.userObj.duel2v2Matches || 0) + 1;
      p.userObj.duelCoins = Math.max(0, Math.round(Number(p.userObj.duelCoins) || 0) + coinsEarned);
      if (didWin) p.userObj.duel2v2Wins = (p.userObj.duel2v2Wins || 0) + 1;
      else if (didLose) p.userObj.duel2v2Losses = (p.userObj.duel2v2Losses || 0) + 1;
      else p.userObj.duel2v2Draws = (p.userObj.duel2v2Draws || 0) + 1;

      if (p.points > 0) {
        const nr = normRounds(p.rounds);
        const oppLabel = p.side === 'a' ? `2v2 vs ${teamBNames}` : `2v2 vs ${teamANames}`;
        const entry = {
          id: crypto.randomBytes(6).toString('hex'),
          username: p.userObj.username,
          points: p.points,
          easyRaw: nr.easy.raw,
          mediumRaw: nr.medium.raw,
          hardRaw: nr.hard.raw,
          extremeRaw: nr.extreme.raw,
          easyPts: nr.easy.pts,
          mediumPts: nr.medium.pts,
          hardPts: nr.hard.pts,
          extremePts: nr.extreme.pts,
          opponent: oppLabel,
          format: '2v2',
          createdAt: now
        };
        db.duelMatchHighScores.push(entry);
        if (p.points > (Number(p.userObj.duelBestMatchPoints) || 0)) {
          p.userObj.duelBestMatchPoints = p.points;
          p.userObj.duelBestMatchBreakdown = {
            easyRaw: entry.easyRaw,
            mediumRaw: entry.mediumRaw,
            hardRaw: entry.hardRaw,
            extremeRaw: entry.extremeRaw,
            easyPts: entry.easyPts,
            mediumPts: entry.mediumPts,
            hardPts: entry.hardPts,
            extremePts: entry.extremePts,
            opponent: entry.opponent,
            achievedAt: now
          };
        }
      }
    }

    bySlot[p.slotId] = {
      slotId: p.slotId,
      username: p.username,
      side: p.side,
      oldElo: p.oldElo,
      newElo,
      delta,
      contributionPct: alloc.contributionPct,
      coinsEarned,
      newCoins: p.userObj ? Math.round(Number(p.userObj.duelCoins) || 0) : coinsEarned
    };
  }

  db.duelMatchHighScores = db.duelMatchHighScores
    .filter(e => e && e.username && Number(e.points) > 0)
    .sort((a, b) => (b.points - a.points) || ((a.createdAt || 0) - (b.createdAt || 0)))
    .slice(0, DB_RETENTION_LIMITS.maxDuelHighScores);

  if (!Array.isArray(db.duelMatchHistory)) db.duelMatchHistory = [];
  if (updatedUserKeys.size > 0) {
    const isDrawMatch = winnerTeam === 'draw';
    const winnerLabel = isDrawMatch
      ? null
      : (winnerTeam === 'a' ? `Team A (${teamANames})` : `Team B (${teamBNames})`);
    const buildTeamRecord = (list) => list.map(p => {
      const r = bySlot[p.slotId];
      return {
        username: p.username,
        oldElo: r.oldElo,
        newElo: r.newElo,
        eloDelta: r.delta,
        contributionPct: r.contributionPct,
        coinsEarned: r.coinsEarned,
        totalPoints: p.points,
        rounds: normRounds(p.rounds)
      };
    });
    db.duelMatchHistory.unshift({
      id: 'dm2_' + crypto.randomBytes(6).toString('hex'),
      format: '2v2',
      createdAt: now,
      readableAt: formatReadableTimestamp(now),
      isDraw: isDrawMatch,
      forfeit: isForfeit,
      winnerTeam,
      winnerUsername: winnerLabel,
      teamA: {
        totalPoints: safeTeamPointsA,
        avgElo: avgEloA,
        teamEloDelta: teamEloDeltaA,
        players: buildTeamRecord(resolvedA)
      },
      teamB: {
        totalPoints: safeTeamPointsB,
        avgElo: avgEloB,
        teamEloDelta: teamEloDeltaB,
        players: buildTeamRecord(resolvedB)
      }
    });
    if (db.duelMatchHistory.length > DB_RETENTION_LIMITS.maxDuelMatchHistory) {
      db.duelMatchHistory = db.duelMatchHistory.slice(0, DB_RETENTION_LIMITS.maxDuelMatchHistory);
    }
  }

  saveDatabase(false);
  return {
    avgEloA,
    avgEloB,
    teamEloDeltaA,
    teamEloDeltaB,
    winnerTeam,
    bySlot
  };
}

/**
 * Returns full Ranked Duel match history for a player (recorded matches + historical pairs
 * reconstructed from `duelMatchHighScores` so past games also display Easy/Med/Hard & opponents).
 */
function getPlayerRankedDuelHistory(username, limit = 60) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const targetKey = cleanName.toLowerCase();
  if (!targetKey) return [];

  const history = [];
  const recorded = Array.isArray(db.duelMatchHistory) ? db.duelMatchHistory : [];

  for (const m of recorded) {
    if (!m) continue;
    if (m.format === '2v2' && m.teamA && m.teamB) {
      const aPlayers = Array.isArray(m.teamA.players) ? m.teamA.players : [];
      const bPlayers = Array.isArray(m.teamB.players) ? m.teamB.players : [];
      const meA = aPlayers.find(p => p && String(p.username || '').toLowerCase() === targetKey);
      const meB = bPlayers.find(p => p && String(p.username || '').toLowerCase() === targetKey);
      if (!meA && !meB) continue;
      const mySide = meA ? 'a' : 'b';
      const me = meA || meB;
      const myTeamList = mySide === 'a' ? aPlayers : bPlayers;
      const oppTeamList = mySide === 'a' ? bPlayers : aPlayers;
      const teammate = myTeamList.find(p => p && String(p.username || '').toLowerCase() !== targetKey);
      const myTeamTotal = mySide === 'a' ? (Number(m.teamA.totalPoints) || 0) : (Number(m.teamB.totalPoints) || 0);
      const oppTeamTotal = mySide === 'a' ? (Number(m.teamB.totalPoints) || 0) : (Number(m.teamA.totalPoints) || 0);
      const outcome = m.isDraw ? 'draw' : (m.winnerTeam === mySide ? 'win' : 'loss');
      const oppNames = oppTeamList.map(p => p.username).filter(Boolean).join(' & ') || 'Opponents';
      const label = teammate ? `2v2 w/ ${teammate.username} vs ${oppNames}` : `2v2 vs ${oppNames}`;

      history.push({
        id: m.id,
        format: '2v2',
        createdAt: Number(m.createdAt) || 0,
        readableAt: m.readableAt || formatReadableTimestamp(m.createdAt),
        outcome,
        opponent: label,
        myTotal: myTeamTotal,
        oppTotal: oppTeamTotal,
        myIndividualPoints: Number(me.totalPoints) || 0,
        myRounds: me.rounds || { easy: { raw: 0, pts: 0 }, medium: { raw: 0, pts: 0 }, hard: { raw: 0, pts: 0 }, extreme: { raw: 0, pts: 0 } },
        oppRounds: (oppTeamList[0] && oppTeamList[0].rounds) || { easy: { raw: 0, pts: 0 }, medium: { raw: 0, pts: 0 }, hard: { raw: 0, pts: 0 }, extreme: { raw: 0, pts: 0 } },
        oldElo: me.oldElo ?? null,
        newElo: me.newElo ?? null,
        eloDelta: typeof me.eloDelta === 'number' ? me.eloDelta : null,
        oppOldElo: mySide === 'a' ? (m.teamB.avgElo ?? null) : (m.teamA.avgElo ?? null),
        oppNewElo: null,
        coinsEarned: Number(me.coinsEarned) || 0,
        eloRecorded: true
      });
      continue;
    }
    if (!m.playerA || !m.playerB) continue;
    const aKey = String(m.playerA.username || '').toLowerCase();
    const bKey = String(m.playerB.username || '').toLowerCase();
    if (aKey !== targetKey && bKey !== targetKey) continue;

    const amA = aKey === targetKey;
    const me = amA ? m.playerA : m.playerB;
    const opp = amA ? m.playerB : m.playerA;
    const myTotal = Number(me.totalPoints) || 0;
    const oppTotal = Number(opp.totalPoints) || 0;
    const outcome = m.isDraw ? 'draw' : (myTotal > oppTotal ? 'win' : (oppTotal > myTotal ? 'loss' : 'draw'));

    history.push({
      id: m.id,
      createdAt: Number(m.createdAt) || 0,
      readableAt: m.readableAt || formatReadableTimestamp(m.createdAt),
      outcome,
      opponent: opp.username || 'Opponent',
      myTotal,
      oppTotal,
      myRounds: me.rounds || { easy: { raw: 0, pts: 0 }, medium: { raw: 0, pts: 0 }, hard: { raw: 0, pts: 0 }, extreme: { raw: 0, pts: 0 } },
      oppRounds: opp.rounds || { easy: { raw: 0, pts: 0 }, medium: { raw: 0, pts: 0 }, hard: { raw: 0, pts: 0 }, extreme: { raw: 0, pts: 0 } },
      oldElo: me.oldElo ?? null,
      newElo: me.newElo ?? null,
      eloDelta: typeof me.eloDelta === 'number' ? me.eloDelta : null,
      oppOldElo: opp.oldElo ?? null,
      oppNewElo: opp.newElo ?? null,
      coinsEarned: Number(me.coinsEarned) || 0,
      eloRecorded: true
    });
  }

  // Reconstruct older ranked matches from `duelMatchHighScores` that happened before `duelMatchHistory` existed
  const hs = Array.isArray(db.duelMatchHighScores) ? db.duelMatchHighScores : [];
  for (let i = 0; i < hs.length; i++) {
    const e = hs[i];
    if (!e || !e.username || String(e.username).toLowerCase() !== targetKey) continue;
    const eTime = Number(e.createdAt) || 0;
    const eOpp = String(e.opponent || '').trim();
    const eOppKey = eOpp.toLowerCase();

    const alreadyRecorded = history.some(h =>
      Math.abs((h.createdAt || 0) - eTime) <= 3000 &&
      String(h.opponent || '').toLowerCase() === eOppKey
    );
    if (alreadyRecorded) continue;

    // Look for reciprocal opponent entry at the exact same match finish timestamp
    const oppEntry = hs.find((o, j) =>
      j !== i &&
      o && o.username && String(o.username).toLowerCase() === eOppKey &&
      String(o.opponent || '').toLowerCase() === targetKey &&
      Math.abs((Number(o.createdAt) || 0) - eTime) <= 2000
    ) || null;

    const myTotal = Math.max(0, Math.round(Number(e.points) || 0));
    const oppTotal = oppEntry ? Math.max(0, Math.round(Number(oppEntry.points) || 0)) : null;
    const outcome = oppEntry
      ? (myTotal > oppTotal ? 'win' : (oppTotal > myTotal ? 'loss' : 'draw'))
      : 'recorded';

    const myE = Number(e.easyRaw) || 0;
    const myM = Number(e.mediumRaw) || 0;
    const myH = Number(e.hardRaw) || 0;
    const myX = Number(e.extremeRaw) || 0;
    const opE = oppEntry ? (Number(oppEntry.easyRaw) || 0) : null;
    const opM = oppEntry ? (Number(oppEntry.mediumRaw) || 0) : null;
    const opH = oppEntry ? (Number(oppEntry.hardRaw) || 0) : null;
    const opX = oppEntry ? (Number(oppEntry.extremeRaw) || 0) : null;

    history.push({
      id: 'hs_' + (e.id || `${i}_${eTime}`),
      createdAt: eTime,
      readableAt: formatReadableTimestamp(eTime),
      outcome,
      opponent: (oppEntry && oppEntry.username) || eOpp || 'Opponent',
      myTotal,
      oppTotal,
      myRounds: {
        easy: { raw: myE, pts: Number(e.easyPts) || myE },
        medium: { raw: myM, pts: Number(e.mediumPts) || (myM * 2) },
        hard: { raw: myH, pts: Number(e.hardPts) || (myH * 3) },
        extreme: { raw: myX, pts: Number(e.extremePts) || (myX * 10) }
      },
      oppRounds: oppEntry ? {
        easy: { raw: opE, pts: Number(oppEntry.easyPts) || opE },
        medium: { raw: opM, pts: Number(oppEntry.mediumPts) || (opM * 2) },
        hard: { raw: opH, pts: Number(oppEntry.hardPts) || (opH * 3) },
        extreme: { raw: opX, pts: Number(oppEntry.extremePts) || (opX * 10) }
      } : null,
      oldElo: null,
      newElo: null,
      eloDelta: null,
      oppOldElo: null,
      oppNewElo: null,
      coinsEarned: null,
      eloRecorded: false
    });
  }

  history.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return limit > 0 ? history.slice(0, limit) : history;
}

/**
 * Builds the Ranked Duels High-Score Leaderboard (most points in 1 ranked 3-round game).
 * Uses `db.duelMatchHighScores` + `users[*].duelBestMatchPoints` so nothing is ever lost.
 */
function buildDuelHighScoreLeaderboard(uniqueOnly = false, limit = 100) {
  const cacheKey = `${uniqueOnly ? 1 : 0}:${limit}`;
  if (cachedDuelHighScoreLb.has(cacheKey)) {
    return cachedDuelHighScoreLb.get(cacheKey);
  }
  const rawList = Array.isArray(db.duelMatchHighScores) ? db.duelMatchHighScores.slice() : [];
  const seenBestByUser = new Set();
  for (const e of rawList) {
    if (e && e.username) seenBestByUser.add(String(e.username).toLowerCase());
  }

  if (db.users && typeof db.users === 'object') {
    for (const u of Object.values(db.users)) {
      if (!u || !u.username || u.banned || u.overAccountLimit) continue;
      const pts = Math.max(0, Math.floor(Number(u.duelBestMatchPoints) || 0));
      if (pts > 0 && !seenBestByUser.has(u.username.toLowerCase())) {
        const bd = u.duelBestMatchBreakdown || {};
        rawList.push({
          id: 'best_' + u.username.toLowerCase(),
          username: u.username,
          points: pts,
          easyRaw: Number(bd.easyRaw) || 0,
          mediumRaw: Number(bd.mediumRaw) || 0,
          hardRaw: Number(bd.hardRaw) || 0,
          extremeRaw: Number(bd.extremeRaw) || 0,
          easyPts: Number(bd.easyPts) || 0,
          mediumPts: Number(bd.mediumPts) || 0,
          hardPts: Number(bd.hardPts) || 0,
          extremePts: Number(bd.extremePts) || 0,
          opponent: bd.opponent || '',
          createdAt: Number(bd.achievedAt) || Number(u.lastNewBestAt) || 0
        });
      }
    }
  }

  const sorted = rawList
    .filter(e => e && e.username && Number(e.points) > 0)
    .sort((a, b) => (b.points - a.points) || ((a.createdAt || 0) - (b.createdAt || 0)));

  const finalItems = [];
  const uniqueUsers = new Set();
  for (const e of sorted) {
    const uKey = String(e.username).toLowerCase();
    const usr = db.users && db.users[uKey];
    if (usr && (usr.banned || usr.overAccountLimit)) continue;
    if (uniqueOnly) {
      if (uniqueUsers.has(uKey)) continue;
      uniqueUsers.add(uKey);
    }
    finalItems.push({
      rank: finalItems.length + 1,
      id: e.id || '',
      username: usr ? usr.username : e.username,
      points: Math.round(Number(e.points) || 0),
      easyRaw: Number(e.easyRaw) || 0,
      mediumRaw: Number(e.mediumRaw) || 0,
      hardRaw: Number(e.hardRaw) || 0,
      extremeRaw: Number(e.extremeRaw) || 0,
      easyPts: Number(e.easyPts) || 0,
      mediumPts: Number(e.mediumPts) || 0,
      hardPts: Number(e.hardPts) || 0,
      extremePts: Number(e.extremePts) || 0,
      opponent: e.opponent || '',
      createdAt: Number(e.createdAt) || 0
    });
    if (finalItems.length >= limit) break;
  }
  cachedDuelHighScoreLb.set(cacheKey, finalItems);
  return finalItems;
}

/**
 * Builds the Ranked Duels Leaderboard with strictly 1 placement per player, sorted by highest Elo.
 */
function buildDuelRankedLeaderboard() {
  if (cachedDuelRankedLb) return cachedDuelRankedLb;
  if (!db.users || typeof db.users !== 'object') return [];
  const seenKeys = new Set();
  const list = [];

  for (const u of Object.values(db.users)) {
    if (!u || !u.username || u.banned || u.overAccountLimit) continue;
    const uKey = String(u.username).toLowerCase();
    if (seenKeys.has(uKey)) continue;
    seenKeys.add(uKey);

    const duelElo = (typeof u.duelElo === 'number' && !Number.isNaN(u.duelElo)) ? u.duelElo : 1000;
    const duelWins = Number(u.duelWins) || 0;
    const duelLosses = Number(u.duelLosses) || 0;
    const duelDraws = Number(u.duelDraws) || 0;
    const duelMatches = Number(u.duelMatches) || (duelWins + duelLosses + duelDraws);
    const bestSingle = Math.max(
      Number(u.records?.easy) || 0,
      Number(u.records?.medium) || 0,
      Number(u.records?.hard) || 0,
      Number(u.records?.extreme) || 0
    );

    list.push({
      username: u.username,
      duelElo,
      duelWins,
      duelLosses,
      duelDraws,
      duelMatches,
      bestSingle,
      selectedSkin: u.selectedSkin || 'classic',
      avatarSkinId: u.avatarSkinId || u.selectedSkin || 'classic'
    });
  }

  list.sort((a, b) => {
    if (b.duelElo !== a.duelElo) return b.duelElo - a.duelElo;
    if (b.duelWins !== a.duelWins) return b.duelWins - a.duelWins;
    if (b.bestSingle !== a.bestSingle) return b.bestSingle - a.bestSingle;
    return a.username.localeCompare(b.username);
  });

  cachedDuelRankedLb = list.map((item, idx) => ({
    rank: idx + 1,
    username: item.username,
    duelElo: item.duelElo,
    duelWins: item.duelWins,
    duelLosses: item.duelLosses,
    duelDraws: item.duelDraws,
    duelMatches: item.duelMatches,
    selectedSkin: item.selectedSkin,
    avatarSkinId: item.avatarSkinId
  }));
  return cachedDuelRankedLb;
}

/**
 * Allows MeDonut Admin to directly set or change any player's Ranked Duel Elo.
 */
function adminUpdatePlayerDuelElo(username, newElo) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }
  const cleanVal = Math.max(0, Math.floor(Number(newElo) || 0));
  const oldVal = typeof user.duelElo === 'number' ? user.duelElo : 1000;
  user.duelElo = cleanVal;

  logDatabaseEvent(
    'ADMIN_ELO_CHANGE',
    user.username,
    `👑 MeDonut updated ${user.username}'s Ranked Duel Elo: ${oldVal} -> ${cleanVal} ELO`,
    { oldElo: oldVal, newElo: cleanVal }
  );
  saveDatabase();
  return {
    username: user.username,
    oldElo: oldVal,
    newElo: cleanVal
  };
}

/**
 * Builds the separate 2v2 Ranked Duels Leaderboard with strictly 1 placement per player,
 * sorted by highest 2v2 Elo. Everyone starts at 1000 Elo in 2v2 duels.
 */
function buildDuel2v2RankedLeaderboard() {
  if (cachedDuel2v2RankedLb) return cachedDuel2v2RankedLb;
  if (!db.users || typeof db.users !== 'object') return [];
  const seenKeys = new Set();
  const list = [];

  for (const u of Object.values(db.users)) {
    if (!u || !u.username || u.banned || u.overAccountLimit) continue;
    const uKey = String(u.username).toLowerCase();
    if (seenKeys.has(uKey)) continue;
    seenKeys.add(uKey);

    const duel2v2Elo = (typeof u.duel2v2Elo === 'number' && !Number.isNaN(u.duel2v2Elo)) ? u.duel2v2Elo : 1000;
    const duel2v2Wins = Number(u.duel2v2Wins) || 0;
    const duel2v2Losses = Number(u.duel2v2Losses) || 0;
    const duel2v2Draws = Number(u.duel2v2Draws) || 0;
    const duel2v2Matches = Number(u.duel2v2Matches) || (duel2v2Wins + duel2v2Losses + duel2v2Draws);
    const bestSingle = Math.max(
      Number(u.records?.easy) || 0,
      Number(u.records?.medium) || 0,
      Number(u.records?.hard) || 0,
      Number(u.records?.extreme) || 0
    );

    list.push({
      username: u.username,
      duel2v2Elo,
      duel2v2Wins,
      duel2v2Losses,
      duel2v2Draws,
      duel2v2Matches,
      bestSingle,
      selectedSkin: u.selectedSkin || 'classic',
      avatarSkinId: u.avatarSkinId || u.selectedSkin || 'classic'
    });
  }

  list.sort((a, b) => {
    if (b.duel2v2Elo !== a.duel2v2Elo) return b.duel2v2Elo - a.duel2v2Elo;
    if (b.duel2v2Wins !== a.duel2v2Wins) return b.duel2v2Wins - a.duel2v2Wins;
    if (b.bestSingle !== a.bestSingle) return b.bestSingle - a.bestSingle;
    return a.username.localeCompare(b.username);
  });

  cachedDuel2v2RankedLb = list.map((item, idx) => ({
    rank: idx + 1,
    username: item.username,
    duel2v2Elo: item.duel2v2Elo,
    duel2v2Wins: item.duel2v2Wins,
    duel2v2Losses: item.duel2v2Losses,
    duel2v2Draws: item.duel2v2Draws,
    duel2v2Matches: item.duel2v2Matches,
    selectedSkin: item.selectedSkin,
    avatarSkinId: item.avatarSkinId
  }));
  return cachedDuel2v2RankedLb;
}

/**
 * Allows MeDonut Admin to directly set or change any player's 2v2 Ranked Duel Elo
 * without affecting their 1v1 Ranked Duel Elo.
 */
function adminUpdatePlayerDuel2v2Elo(username, newElo) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }
  const cleanVal = Math.max(0, Math.floor(Number(newElo) || 0));
  const oldVal = (typeof user.duel2v2Elo === 'number' && !Number.isNaN(user.duel2v2Elo)) ? user.duel2v2Elo : 1000;
  user.duel2v2Elo = cleanVal;

  logDatabaseEvent(
    'ADMIN_2V2_ELO_CHANGE',
    user.username,
    `👑 MeDonut updated ${user.username}'s 2v2 Ranked Duel Elo: ${oldVal} -> ${cleanVal} ELO`,
    { oldElo: oldVal, newElo: cleanVal, mode: '2v2' }
  );
  saveDatabase();
  return {
    username: user.username,
    oldElo: oldVal,
    newElo: cleanVal
  };
}

/**
 * Allows MeDonut to manually update a player's Ranked Duels Total Points leaderboard score
 * (duelBestMatchPoints + duelMatchHighScores) cleanly in both positive and negative directions.
 */
function adminUpdatePlayerDuelPoints(username, newPoints) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  if (!uKey) {
    throw new Error('Target username is required.');
  }
  const user = db.users && db.users[uKey];
  if (!Array.isArray(db.duelMatchHighScores)) {
    db.duelMatchHighScores = [];
  }
  const existingEntries = db.duelMatchHighScores.filter(
    e => e && e.username && String(e.username).toLowerCase() === uKey
  );
  if (!user && existingEntries.length === 0) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }

  const displayName = user ? user.username : (existingEntries[0].username || cleanName);
  const oldFromList = existingEntries.reduce(
    (mx, e) => Math.max(mx, Math.floor(Number(e.points) || 0)),
    0
  );
  const oldVal = user
    ? Math.max(Math.floor(Number(user.duelBestMatchPoints) || 0), oldFromList)
    : oldFromList;
  const cleanVal = Math.max(0, Math.floor(Number(newPoints) || 0));
  const now = Date.now();

  // Remove old entries for this user first so syncAndRebuildOverview never restores an older higher score
  db.duelMatchHighScores = db.duelMatchHighScores.filter(
    e => e && e.username && String(e.username).toLowerCase() !== uKey
  );

  let nextBreakdown = null;
  if (cleanVal > 0) {
    nextBreakdown = {
      easyRaw: 0,
      mediumRaw: 0,
      hardRaw: 0,
      extremeRaw: 0,
      easyPts: 0,
      mediumPts: 0,
      hardPts: 0,
      extremePts: 0,
      opponent: 'Admin Edited',
      achievedAt: now
    };
    db.duelMatchHighScores.push({
      id: 'admin_pts_' + crypto.randomBytes(6).toString('hex'),
      username: displayName,
      points: cleanVal,
      easyRaw: 0,
      mediumRaw: 0,
      hardRaw: 0,
      extremeRaw: 0,
      easyPts: 0,
      mediumPts: 0,
      hardPts: 0,
      extremePts: 0,
      opponent: 'Admin Edited',
      createdAt: now
    });
    db.duelMatchHighScores = db.duelMatchHighScores
      .filter(e => e && e.username && Number(e.points) > 0)
      .sort((a, b) => (b.points - a.points) || ((a.createdAt || 0) - (b.createdAt || 0)))
      .slice(0, DB_RETENTION_LIMITS.maxDuelHighScores);
  }

  if (user) {
    user.duelBestMatchPoints = cleanVal;
    user.duelBestMatchBreakdown = nextBreakdown;
  }
  if (db.playerRecordsOverview && db.playerRecordsOverview[displayName]) {
    db.playerRecordsOverview[displayName].duelBestMatchPoints = cleanVal;
    db.playerRecordsOverview[displayName].duelBestMatchBreakdown = nextBreakdown;
  }

  logDatabaseEvent(
    'ADMIN_DUEL_POINTS_CHANGE',
    displayName,
    `👑 MeDonut updated ${displayName}'s Duel Total Points: ${oldVal} -> ${cleanVal} pts`,
    { oldPoints: oldVal, newPoints: cleanVal }
  );
  saveDatabase();
  return {
    username: displayName,
    oldPoints: oldVal,
    newPoints: cleanVal
  };
}

function normalizeClientIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return '';
  let ip = rawIp.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  return ip.slice(0, 64);
}

function appendUniqueLimited(arr, val, maxLen = 15) {
  if (!val) return { list: Array.isArray(arr) ? arr : [], changed: false };
  const clean = String(val).trim().slice(0, 128);
  if (!clean) return { list: Array.isArray(arr) ? arr : [], changed: false };
  const existing = Array.isArray(arr) ? arr.slice() : [];
  if (existing[0] === clean) return { list: existing, changed: false };
  const idx = existing.indexOf(clean);
  if (idx !== -1) {
    existing.splice(idx, 1);
  }
  existing.unshift(clean);
  if (existing.length > maxLen) existing.length = maxLen;
  return { list: existing, changed: idx === -1 };
}

/**
 * Records client network/device signals (IP, persistent Browser Device ID, Hardware Fingerprint,
 * and Browser Known Accounts) onto a user account so alt accounts can be detected reliably
 * beyond IP alone and across older accounts when returning.
 */
function trackUserClientSignals(user, clientInfo = {}, persistIfNew = true) {
  if (!user || typeof user !== 'object') return false;
  let dirty = false;

  const ip = normalizeClientIp(clientInfo.ip || '');
  const deviceId = typeof clientInfo.deviceId === 'string' ? clientInfo.deviceId.trim().slice(0, 80) : '';
  const cookieId = typeof clientInfo.cookieId === 'string' ? clientInfo.cookieId.trim().slice(0, 80) : '';
  const cookieAccepted = Boolean(clientInfo.cookieAccepted);
  const fingerprint = typeof clientInfo.fingerprint === 'string' ? clientInfo.fingerprint.trim().slice(0, 80) : '';
  const knownAccounts = Array.isArray(clientInfo.knownAccounts) ? clientInfo.knownAccounts : [];

  if (cookieAccepted && !user.cookieAccepted) {
    user.cookieAccepted = true;
    dirty = true;
  }

  if (cookieId && cookieId.length >= 6) {
    const res = appendUniqueLimited(user.cookieIds, cookieId, 15);
    user.cookieIds = res.list;
    user.lastCookieId = cookieId;
    if (res.changed) dirty = true;
  }

  if (ip && ip !== 'unknown') {
    const res = appendUniqueLimited(user.ips, ip, 15);
    user.ips = res.list;
    user.lastIp = ip;
    if (res.changed) dirty = true;
  }

  if (deviceId && deviceId.length >= 6) {
    const res = appendUniqueLimited(user.deviceIds, deviceId, 15);
    user.deviceIds = res.list;
    user.lastDeviceId = deviceId;
    if (res.changed) dirty = true;
  }

  if (fingerprint && fingerprint.length >= 6) {
    const res = appendUniqueLimited(user.fingerprints, fingerprint, 15);
    user.fingerprints = res.list;
    user.lastFingerprint = fingerprint;
    if (res.changed) dirty = true;
  }

  const selfKey = String(user.username || '').toLowerCase();
  for (const rawName of knownAccounts) {
    const k = String(rawName || '').trim().toLowerCase();
    if (!k || k === selfKey || !db.users || !db.users[k]) continue;
    const res = appendUniqueLimited(user.linkedAccounts, k, 20);
    user.linkedAccounts = res.list;
    if (res.changed) dirty = true;

    const otherUser = db.users[k];
    if (selfKey && otherUser && typeof otherUser === 'object') {
      const otherRes = appendUniqueLimited(otherUser.linkedAccounts, selfKey, 20);
      otherUser.linkedAccounts = otherRes.list;
      if (otherRes.changed) dirty = true;
    }
  }

  if (dirty) {
    user.lastSignalAt = Date.now();
    if (persistIfNew) {
      saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true, runsUnchanged: true, deferred: true });
    }
  }
  return dirty;
}

const MIN_ALT_CONFIDENCE = 80;

/**
 * Builds clean server-side alt detection context using ONLY accepted browser cookies,
 * persistent browser device IDs, and same-browser account history chains.
 * Strictly excludes login/logout timing guesses, usernames, Wi-Fi/IPs, and PC hardware specs.
 */
function buildAltForensicContext(allUsersObj = null) {
  const usersMap = allUsersObj || (db && db.users) || {};

  // Build transitive browser/cookie/device cluster graph (A <-> B <-> C across linkedAccounts + cookieIds + deviceIds)
  const adj = new Map();
  const devOwners = new Map();
  const cookieOwners = new Map();
  const linkNodes = (k1, k2) => {
    if (!k1 || !k2 || k1 === k2) return;
    if (!adj.has(k1)) adj.set(k1, new Set());
    if (!adj.has(k2)) adj.set(k2, new Set());
    adj.get(k1).add(k2);
    adj.get(k2).add(k1);
  };
  for (const [k, u] of Object.entries(usersMap)) {
    if (!u || !u.username) continue;
    const uk = String(u.username || k).toLowerCase();
    if (Array.isArray(u.linkedAccounts)) {
      for (const lk of u.linkedAccounts) {
        const lkl = String(lk || '').toLowerCase();
        if (lkl && usersMap[lkl]) linkNodes(uk, lkl);
      }
    }
    const devs = Array.isArray(u.deviceIds) ? u.deviceIds : (u.lastDeviceId ? [u.lastDeviceId] : []);
    for (const d of devs) {
      if (!d) continue;
      if (!devOwners.has(d)) devOwners.set(d, []);
      devOwners.get(d).push(uk);
    }
    const cookies = Array.isArray(u.cookieIds) ? u.cookieIds : (u.lastCookieId ? [u.lastCookieId] : []);
    for (const c of cookies) {
      if (!c) continue;
      if (!cookieOwners.has(c)) cookieOwners.set(c, []);
      cookieOwners.get(c).push(uk);
    }
  }
  for (const owners of devOwners.values()) {
    for (let i = 1; i < owners.length; i++) {
      linkNodes(owners[0], owners[i]);
    }
  }
  for (const owners of cookieOwners.values()) {
    for (let i = 1; i < owners.length; i++) {
      linkNodes(owners[0], owners[i]);
    }
  }

  const browserClusterId = new Map();
  let nextClusterId = 1;
  for (const uk of adj.keys()) {
    if (browserClusterId.has(uk)) continue;
    const cid = nextClusterId++;
    const stack = [uk];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (browserClusterId.has(cur)) continue;
      browserClusterId.set(cur, cid);
      const neighbors = adj.get(cur);
      if (neighbors) {
        for (const nb of neighbors) {
          if (!browserClusterId.has(nb)) stack.push(nb);
        }
      }
    }
  }

  const getClusterHopDistance = (kA, kB) => {
    const cA = browserClusterId.get(kA);
    const cB = browserClusterId.get(kB);
    if (!cA || !cB || cA !== cB) return Infinity;
    const visited = new Set([kA]);
    const queue = [[kA, 0]];
    while (queue.length > 0) {
      const [cur, dist] = queue.shift();
      if (cur === kB) return dist;
      const nbs = adj.get(cur);
      if (!nbs) continue;
      for (const nb of nbs) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push([nb, dist + 1]);
        }
      }
    }
    return Infinity;
  };

  return {
    browserClusterId,
    getClusterHopDistance
  };
}

function computeAltAccountMatches(targetUser, allUsersObj, forensicCtx = null) {
  if (!targetUser || !allUsersObj || typeof allUsersObj !== 'object') {
    return { matches: [], sameNetworkUsers: [] };
  }
  const ctx = forensicCtx || buildAltForensicContext(allUsersObj);
  const targetKey = String(targetUser.username || '').toLowerCase();
  const tCookies = new Set(Array.isArray(targetUser.cookieIds) ? targetUser.cookieIds : (targetUser.lastCookieId ? [targetUser.lastCookieId] : []));
  const tDevices = new Set(Array.isArray(targetUser.deviceIds) ? targetUser.deviceIds : (targetUser.lastDeviceId ? [targetUser.lastDeviceId] : []));
  const tLinked = new Set(Array.isArray(targetUser.linkedAccounts) ? targetUser.linkedAccounts : []);
  const tCluster = ctx.browserClusterId ? ctx.browserClusterId.get(targetKey) : null;

  const matches = [];

  for (const [uKey, other] of Object.entries(allUsersObj)) {
    if (!other || !other.username) continue;
    const oKey = String(other.username || uKey).toLowerCase();
    if (oKey === targetKey) continue;

    const oCookies = Array.isArray(other.cookieIds) ? other.cookieIds : (other.lastCookieId ? [other.lastCookieId] : []);
    const oDevices = Array.isArray(other.deviceIds) ? other.deviceIds : (other.lastDeviceId ? [other.lastDeviceId] : []);
    const oLinked = Array.isArray(other.linkedAccounts) ? other.linkedAccounts : [];

    const sharedCookieIds = oCookies.filter(c => tCookies.has(c));
    const sharedDeviceIds = oDevices.filter(d => tDevices.has(d));
    const sameBrowserSwitch = tLinked.has(oKey) || oLinked.includes(targetKey);
    const oCluster = ctx.browserClusterId ? ctx.browserClusterId.get(oKey) : null;
    const transitiveBrowserLink = Boolean(tCluster && oCluster && tCluster === oCluster) && !sameBrowserSwitch && sharedCookieIds.length === 0 && sharedDeviceIds.length === 0;

    // Strictly exclude timing/switch guesses, usernames, Wi-Fi/IPs, and PC hardware specs!
    let score = 0;
    const forensicReasons = [];
    const labelParts = [];

    if (sharedCookieIds.length > 0 || sameBrowserSwitch || sharedDeviceIds.length > 0) {
      score = 100;
      if (sharedCookieIds.length > 0) {
        forensicReasons.push('Confirmed Same Accepted Browser Cookie ID (100%)');
        labelParts.push('Accepted Cookie ID');
      }
      if (sameBrowserSwitch) {
        forensicReasons.push('Confirmed Same-Browser Account History (both accounts used in same browser)');
        labelParts.push('Same-Browser Account History');
      }
      if (sharedDeviceIds.length > 0) {
        forensicReasons.push('Confirmed Same Persistent Browser Device ID');
        labelParts.push('Device ID');
      }
    } else if (transitiveBrowserLink) {
      const hops = ctx.getClusterHopDistance ? ctx.getClusterHopDistance(targetKey, oKey) : 2;
      score = hops <= 2 ? 95 : 91;
      forensicReasons.push(`Confirmed via Linked Cookie / Browser Device Chain (${hops}-hop)`);
      labelParts.push('Linked Cookie/Device Chain');
    }

    if (score < MIN_ALT_CONFIDENCE) continue;

    const confidenceTier = score === 100 ? 'certain' : 'high';
    const oCreated = Number(other.createdAt) || 0;
    const oLoginCount = Number(other.loginCount) || 0;

    matches.push({
      username: other.username,
      usernameKey: oKey,
      confidenceScore: score,
      confidenceTier,
      confidenceLabel: score === 100
        ? `Confirmed 100% (${labelParts.join(' + ')})`
        : `High Confidence (${labelParts.join(' + ')})`,
      differentPcConfirmed: false,
      sameBrowserSwitch,
      transitiveBrowserLink,
      forensicReasons,
      sharedCookieIds,
      sharedDeviceIds,
      sharedFingerprints: [],
      sharedIps: [],
      cookieAccepted: Boolean(other.cookieAccepted),
      lastCookieId: other.lastCookieId || oCookies[0] || '',
      cookieIds: oCookies,
      lastDeviceId: other.lastDeviceId || oDevices[0] || '',
      deviceIds: oDevices,
      createdAt: oCreated,
      lastLoginAt: Number(other.lastLoginAt) || 0,
      lastLoginReadable: other.lastLoginReadable || formatReadableTimestamp(other.lastLoginAt) || 'Unknown',
      loginCount: oLoginCount,
      duelElo: typeof other.duelElo === 'number' ? other.duelElo : 1000,
      records: other.records || { easy: 0, medium: 0, hard: 0, extreme: 0 },
      duelCoins: Math.round(Number(other.duelCoins) || 0),
      banned: Boolean(other.banned),
      overAccountLimit: Boolean(other.overAccountLimit),
      isPrimaryBestAccount: Boolean(other.isPrimaryBestAccount),
      clusterRank: Number(other.clusterRank) || 1,
      effectiveMaxAccounts: Number(other.effectiveMaxAccounts) || 5,
      priorityScore: scoreUserAccountPriority(other)
    });
  }

  matches.sort((a, b) => (b.confidenceScore - a.confidenceScore) || ((b.priorityScore || 0) - (a.priorityScore || 0)) || ((b.lastLoginAt || 0) - (a.lastLoginAt || 0)));
  return { matches, sameNetworkUsers: [] };
}

/**
 * Enriches `db.playerRecordsOverview` entries with browser/cookie & 80%+ alt counts
 * and enforces per-player / global account limit rules cleanly without auto-deleting accounts.
 */
function enrichOverviewWithClientSignals() {
  if (!db || !db.playerRecordsOverview || !db.users) return;
  const forensicCtx = buildAltForensicContext(db.users);
  enforceAllClusterAccountLimits(forensicCtx);
  for (const [ovName, ovData] of Object.entries(db.playerRecordsOverview)) {
    if (!ovData || typeof ovData !== 'object') continue;
    const uKey = String(ovData.username || ovName).toLowerCase();
    const user = db.users[uKey];
    if (!user) continue;

    const ips = Array.isArray(user.ips) ? user.ips : (user.lastIp ? [user.lastIp] : []);
    const cookies = Array.isArray(user.cookieIds) ? user.cookieIds : (user.lastCookieId ? [user.lastCookieId] : []);
    const deviceIds = Array.isArray(user.deviceIds) ? user.deviceIds : (user.lastDeviceId ? [user.lastDeviceId] : []);
    const fingerprints = Array.isArray(user.fingerprints) ? user.fingerprints : (user.lastFingerprint ? [user.lastFingerprint] : []);
    const { matches } = computeAltAccountMatches(user, db.users, forensicCtx);

    ovData.cookieAccepted = Boolean(user.cookieAccepted);
    ovData.lastCookieId = user.lastCookieId || cookies[0] || '';
    ovData.cookieIds = cookies;
    ovData.lastIp = user.lastIp || ips[0] || '';
    ovData.ips = ips;
    ovData.lastDeviceId = user.lastDeviceId || deviceIds[0] || '';
    ovData.deviceIds = deviceIds;
    ovData.lastFingerprint = user.lastFingerprint || fingerprints[0] || '';
    ovData.fingerprints = fingerprints;
    ovData.linkedAccounts = Array.isArray(user.linkedAccounts) ? user.linkedAccounts : [];
    ovData.altAccountCount = matches.length;
    ovData.highConfidenceAltCount = matches.filter(m => m.confidenceScore >= MIN_ALT_CONFIDENCE).length;
    ovData.sameNetworkCount = 0;
    ovData.maxAccounts = (typeof user.maxAccounts === 'number' && user.maxAccounts >= 1) ? Math.floor(user.maxAccounts) : null;
    ovData.effectiveMaxAccounts = Number(user.effectiveMaxAccounts) || Math.max(1, Math.min(50, Math.floor(Number(db.adminSettings && db.adminSettings.defaultMaxAccounts) || 5)));
    ovData.overAccountLimit = Boolean(user.overAccountLimit);
    ovData.isPrimaryBestAccount = user.isPrimaryBestAccount !== undefined ? Boolean(user.isPrimaryBestAccount) : true;
    ovData.primaryBestUsername = user.primaryBestUsername || user.username;
    ovData.clusterRank = Number(user.clusterRank) || 1;
    ovData.clusterAccountCount = Number(user.clusterAccountCount) || 1;
  }
}

/**
 * Finds all 80%+ confidence alt accounts for a target player using Accepted Cookies,
 * Browser Device IDs, and Same-Browser Account History chains.
 * Excludes login/logout timing guesses, usernames, Wi-Fi/IPs, and shared laptop hardware specs.
 */
function findAltAccountsForUser(username) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }
  const forensicCtx = buildAltForensicContext(db.users);
  const { matches } = computeAltAccountMatches(user, db.users, forensicCtx);
  return {
    target: {
      username: user.username,
      usernameKey: uKey,
      cookieAccepted: Boolean(user.cookieAccepted),
      lastCookieId: user.lastCookieId || '',
      cookieIds: Array.isArray(user.cookieIds) ? user.cookieIds : (user.lastCookieId ? [user.lastCookieId] : []),
      deviceIds: Array.isArray(user.deviceIds) ? user.deviceIds : (user.lastDeviceId ? [user.lastDeviceId] : []),
      lastDeviceId: user.lastDeviceId || '',
      linkedAccounts: Array.isArray(user.linkedAccounts) ? user.linkedAccounts : [],
      createdAt: Number(user.createdAt) || 0,
      lastLoginAt: Number(user.lastLoginAt) || 0,
      lastLoginReadable: user.lastLoginReadable || formatReadableTimestamp(user.lastLoginAt) || 'Unknown',
      records: user.records || { easy: 0, medium: 0, hard: 0, extreme: 0 },
      duelElo: typeof user.duelElo === 'number' ? user.duelElo : 1000,
      banned: Boolean(user.banned),
      maxAccounts: (typeof user.maxAccounts === 'number' && user.maxAccounts >= 1) ? Math.floor(user.maxAccounts) : null,
      effectiveMaxAccounts: Number(user.effectiveMaxAccounts) || 5,
      overAccountLimit: Boolean(user.overAccountLimit),
      isPrimaryBestAccount: user.isPrimaryBestAccount !== undefined ? Boolean(user.isPrimaryBestAccount) : true,
      primaryBestUsername: user.primaryBestUsername || user.username,
      clusterRank: Number(user.clusterRank) || 1,
      clusterAccountCount: Number(user.clusterAccountCount) || (1 + matches.length),
      priorityScore: scoreUserAccountPriority(user),
      sameNetworkUsers: []
    },
    matches,
    sameNetworkUsers: []
  };
}

/**
 * Permanently deletes a player account and purges their sessions, leaderboard runs, and duel high scores.
 * Uses debounced single-file save (fast bulk deletion without redundant full backups per click).
 */
function deletePlayerAccountAdmin(username) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  if (!uKey || !db.users || !db.users[uKey]) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }
  if (uKey === 'medonut') {
    throw new Error('Cannot delete the primary MeDonut admin account.');
  }

  const deletedUser = db.users[uKey];
  const displayName = deletedUser.username || cleanName;
  delete db.users[uKey];

  for (const other of Object.values(db.users)) {
    if (other && Array.isArray(other.linkedAccounts)) {
      const idx = other.linkedAccounts.indexOf(uKey);
      if (idx !== -1) other.linkedAccounts.splice(idx, 1);
    }
  }

  let removedSessions = 0;
  if (db.sessions && typeof db.sessions === 'object') {
    for (const [tok, sess] of Object.entries(db.sessions)) {
      if (sess && ((sess.usernameKey && sess.usernameKey.toLowerCase() === uKey) || (sess.username && sess.username.toLowerCase() === uKey))) {
        delete db.sessions[tok];
        removedSessions++;
      }
    }
  }

  let removedRuns = 0;
  if (db.runs && typeof db.runs === 'object') {
    ALL_MODES.forEach(diff => {
      if (!Array.isArray(db.runs[diff])) return;
      const before = db.runs[diff].length;
      db.runs[diff] = db.runs[diff].filter(r => !r || !r.username || r.username.toLowerCase() !== uKey);
      removedRuns += (before - db.runs[diff].length);
    });
  }

  if (Array.isArray(db.duelMatchHighScores)) {
    db.duelMatchHighScores = db.duelMatchHighScores.filter(
      e => !e || !e.username || e.username.toLowerCase() !== uKey
    );
  }
  if (Array.isArray(db.duelMatchHistory)) {
    db.duelMatchHistory = db.duelMatchHistory.filter(
      m => !m || (
        (!m.playerA || !m.playerA.username || m.playerA.username.toLowerCase() !== uKey) &&
        (!m.playerB || !m.playerB.username || m.playerB.username.toLowerCase() !== uKey)
      )
    );
  }

  if (db.playerRecordsOverview && typeof db.playerRecordsOverview === 'object') {
    for (const ovKey of Object.keys(db.playerRecordsOverview)) {
      if (ovKey.toLowerCase() === uKey) {
        delete db.playerRecordsOverview[ovKey];
      }
    }
  }

  logDatabaseEvent(
    'ACCOUNT_DELETED',
    displayName,
    `🗑️ MeDonut permanently deleted account "${displayName}" (${removedRuns} runs & ${removedSessions} sessions removed)`,
    { deletedUsername: displayName, lastIp: deletedUser.lastIp || '', removedRuns, removedSessions }
  );

  saveDatabase(false);
  return {
    deletedUsername: displayName,
    removedRuns,
    removedSessions
  };
}

function pickWeightedCaseItem(pool) {
  let totalWeight = 0;
  for (const item of pool) {
    totalWeight += Math.max(1, Math.round(Number(item.weight) || 0));
  }
  if (totalWeight <= 0) return pool[0];
  let roll = crypto.randomInt(0, totalWeight);
  for (const item of pool) {
    const w = Math.max(1, Math.round(Number(item.weight) || 0));
    if (roll < w) return item;
    roll -= w;
  }
  return pool[pool.length - 1];
}

/**
 * Authoritative server-side RNG case opening for the 250 / 500 / 1000 Duel Coins cases.
 */
function openBackgroundCaseForUser(username, caseId) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) throw new Error('Player account not found.');
  if (user.banned) throw new Error('Banned accounts cannot open cases.');

  const caseObj = (BACKGROUND_CASES || []).find(c => c.id === caseId);
  if (!caseObj) throw new Error('Invalid case selected.');

  const price = Math.max(1, Math.round(Number(caseObj.price) || 0));
  const currentCoins = Math.max(0, Math.round(Number(user.duelCoins) || 0));
  if (currentCoins < price) {
    throw new Error(`Not enough Duel Coins! Need ${price} 🪙 (you have ${currentCoins} 🪙). Play Ranked Duels to earn coins!`);
  }

  const allCaseItems = (BACKGROUND_SKINS || [])
    .filter(b => b && (b.caseId === caseId || (Array.isArray(b.caseIds) && b.caseIds.includes(caseId))))
    .map(b => {
      const effWeight = (b.caseWeights && typeof b.caseWeights[caseId] === 'number') ? b.caseWeights[caseId] : Number(b.weight) || 0;
      const effDropPct = (b.caseDropPcts && typeof b.caseDropPcts[caseId] === 'number') ? b.caseDropPcts[caseId] : Number(b.dropPct) || 0;
      return { ...b, weight: effWeight, dropPct: effDropPct };
    })
    .filter(b => b.weight > 0);
  if (allCaseItems.length === 0) throw new Error('No background skins configured in this case.');

  const lockedList = Array.isArray(user.adminLockedSkins) ? user.adminLockedSkins : [];
  const eligiblePool = allCaseItems.filter(b => !lockedList.includes(b.id));
  const pool = eligiblePool.length > 0 ? eligiblePool : allCaseItems;

  const wonItem = pickWeightedCaseItem(pool);
  user.duelCoins = currentCoins - price;

  if (!Array.isArray(user.unlockedBackgrounds)) user.unlockedBackgrounds = [];
  if (!Array.isArray(user.grantedSkins)) user.grantedSkins = [];

  const alreadyOwned = user.unlockedBackgrounds.includes(wonItem.id) || user.grantedSkins.includes(wonItem.id);
  let refundCoins = 0;
  if (alreadyOwned) {
    refundCoins = Math.round(price * 0.5);
    user.duelCoins += refundCoins;
  } else if (!lockedList.includes(wonItem.id)) {
    user.unlockedBackgrounds.push(wonItem.id);
  }
  user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;

  // Build 45-slot CS:GO-style weighted roulette strip with wonItem pinned cleanly at index 38
  const WIN_INDEX = 38;
  const TOTAL_SLOTS = 45;
  const spinReel = [];
  for (let i = 0; i < TOTAL_SLOTS; i++) {
    const pick = (i === WIN_INDEX) ? wonItem : pickWeightedCaseItem(allCaseItems);
    spinReel.push({
      id: pick.id,
      name: pick.name,
      emoji: pick.emoji,
      rarity: pick.rarity,
      dropPct: pick.dropPct,
      colors: pick.colors,
      pattern: pick.pattern,
      specialType: pick.specialType || null
    });
  }

  const extraMsg = alreadyOwned
    ? ` (duplicate -> +${refundCoins} 🪙 refund)`
    : (wonItem.dropPct <= 1 ? ` 🎉 RARE ${wonItem.dropPct}% DROP!` : '');
  logDatabaseEvent(
    'CASE_OPENED',
    user.username,
    `📦 ${user.username} opened "${caseObj.name}" (${price} 🪙) and unboxed ${wonItem.emoji} ${wonItem.name} (${wonItem.dropPct}%)${extraMsg}`,
    { caseId, price, wonId: wonItem.id, isDuplicate: alreadyOwned, refundCoins, newBalance: user.duelCoins }
  );
  saveDatabase(false);

  return {
    ok: true,
    caseId: caseObj.id,
    caseName: caseObj.name,
    price,
    wonItem: {
      id: wonItem.id,
      name: wonItem.name,
      emoji: wonItem.emoji,
      rarity: wonItem.rarity,
      dropPct: wonItem.dropPct,
      desc: wonItem.desc,
      colors: wonItem.colors,
      pattern: wonItem.pattern,
      specialType: wonItem.specialType || null
    },
    isDuplicate: alreadyOwned,
    refundCoins,
    newBalance: Math.round(Number(user.duelCoins) || 0),
    unlockedBackgrounds: user.unlockedBackgrounds,
    spinReel,
    winIndex: WIN_INDEX
  };
}

/**
 * Validates and persists a user's Custom Picture (`bg_custom_image`) or automatically
 * sliced 15-frame Custom Video (`bg_custom_video`). Forces strict <= 15 frames server-side.
 */
function saveUserCustomBackgroundMedia(username, payload = {}) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) throw new Error('Player account not found.');
  if (user.banned) throw new Error('Banned accounts cannot upload custom backgrounds.');

  const mediaType = payload.mediaType === 'video'
    ? 'video'
    : (payload.mediaType === 'draw' ? 'draw' : 'image');
  const now = Date.now();
  const validImageUrl = (s) => (
    typeof s === 'string' &&
    s.length >= 32 &&
    s.length <= 5200000 &&
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)
  );
  const validVideoDataUrl = (s) => (
    typeof s === 'string' &&
    s.length >= 64 &&
    s.length <= 13500000 &&
    /^data:video\/(mp4|webm|ogg|quicktime)(?:;[a-z0-9=._,\s-]+)*;base64,[A-Za-z0-9+/=]+$/i.test(s)
  );

  if (mediaType === 'draw') {
    if (!isSkinUnlockedForUser('bg_custom_draw', user)) {
      throw new Error('You must unlock "Draw-Your-Own Background" (1.0% in 250 🪙 Case or 2.5% in 500 🪙 Case) first!');
    }
    const img = payload.imageDataUrl;
    if (!validImageUrl(img)) {
      throw new Error('Invalid or oversized drawing image (must be PNG/JPG/WebP under 3.8 MB).');
    }
    user.customBackgroundDrawing = img;
    user.customBgUpdatedAt = now;
    user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;
    if (payload.autoEquip !== false) {
      user.selectedBackground = 'bg_custom_draw';
    }
    logDatabaseEvent('CUSTOM_BG_DRAW', user.username, `🎨 ${user.username} painted & saved a HD Custom Drawn Background!`);
    saveDatabase(false);
    return {
      ok: true,
      mediaType: 'draw',
      selectedBackground: user.selectedBackground,
      customBackgroundDrawing: user.customBackgroundDrawing,
      customBgUpdatedAt: user.customBgUpdatedAt
    };
  }

  if (mediaType === 'image') {
    if (!isSkinUnlockedForUser('bg_custom_image', user)) {
      throw new Error('You must unlock "Custom Picture Background" (1.0% drop in the 1000 🪙 Case) first!');
    }
    const img = payload.imageDataUrl;
    if (!validImageUrl(img)) {
      throw new Error('Invalid or oversized image file (must be PNG/JPG/WebP under 3.8 MB).');
    }
    user.customBackgroundImage = img;
    user.customBgUpdatedAt = now;
    user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;
    if (payload.autoEquip !== false) {
      user.selectedBackground = 'bg_custom_image';
    }
    logDatabaseEvent('CUSTOM_BG_UPLOAD', user.username, `🖼️ ${user.username} uploaded a Full HD Custom Picture Background!`);
    saveDatabase(false);
    return {
      ok: true,
      mediaType: 'image',
      selectedBackground: user.selectedBackground,
      customBackgroundImage: user.customBackgroundImage,
      customBgUpdatedAt: user.customBgUpdatedAt
    };
  }

  // Video -> Real HD trimmed video clip (up to 30 seconds) OR legacy frame array
  if (!isSkinUnlockedForUser('bg_custom_video', user)) {
    throw new Error('You must unlock "Custom Video (HD 30s Loop)" (0.1% drop in the 1000 🪙 Case) first!');
  }

  if (typeof payload.videoDataUrl === 'string' && payload.videoDataUrl.length > 0) {
    if (!validVideoDataUrl(payload.videoDataUrl)) {
      throw new Error('Invalid or oversized video file (must be MP4/WebM under 9.5 MB after trimming/compression).');
    }
    const rawStart = Math.max(0, Number(payload.startSec) || 0);
    const rawSourceDur = Number(payload.sourceDurationSec || payload.durationSec);
    const rawEnd = Number(payload.endSec);
    const sourceDurationSec = (Number.isFinite(rawSourceDur) && rawSourceDur > 0.1)
      ? Math.min(36000, rawSourceDur)
      : ((Number.isFinite(rawEnd) && rawEnd > rawStart) ? rawEnd : Math.min(30, rawStart + 30));
    const endSec = (Number.isFinite(rawEnd) && rawEnd > rawStart)
      ? Math.min(sourceDurationSec, rawEnd)
      : Math.min(sourceDurationSec, rawStart + 30);
    const clipDurationSec = Number(Math.max(0, endSec - rawStart).toFixed(2));
    if (clipDurationSec < 0.2) {
      throw new Error('Selected video clip must be at least 0.2 seconds long.');
    }
    if (clipDurationSec > 30.25) {
      throw new Error('Custom video clips can be at most 30 seconds long. Please trim a section up to 30s.');
    }

    const poster = (typeof payload.poster === 'string' && validImageUrl(payload.poster)) ? payload.poster : null;
    const width = Math.max(0, Math.min(3840, Math.round(Number(payload.width) || 0)));
    const height = Math.max(0, Math.min(2160, Math.round(Number(payload.height) || 0)));

    user.customBackgroundVideo = {
      format: 'video',
      videoDataUrl: payload.videoDataUrl,
      poster,
      startSec: Number(rawStart.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      clipDurationSec,
      sourceDurationSec: Number(sourceDurationSec.toFixed(2)),
      width,
      height,
      updatedAt: now
    };
    user.customBgUpdatedAt = now;
    user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;
    if (payload.autoEquip !== false) {
      user.selectedBackground = 'bg_custom_video';
    }
    logDatabaseEvent(
      'CUSTOM_BG_UPLOAD',
      user.username,
      `🎬 ${user.username} uploaded a HD Custom Video Background (${clipDurationSec}s${width && height ? `, ${width}×${height}` : ''})!`
    );
    saveDatabase(false);
    return {
      ok: true,
      mediaType: 'video',
      format: 'video',
      clipDurationSec,
      selectedBackground: user.selectedBackground,
      customBackgroundVideo: user.customBackgroundVideo,
      customBgUpdatedAt: user.customBgUpdatedAt
    };
  }

  // Legacy frame-loop fallback (up to 60 frames)
  if (!Array.isArray(payload.frames) || payload.frames.length === 0) {
    throw new Error('No valid video clip received. Please pick an MP4 or WebM video file.');
  }
  const cappedFrames = payload.frames.slice(0, 60).filter(f => validImageUrl(f));
  if (cappedFrames.length === 0) {
    throw new Error('Invalid video frame data received.');
  }
  const totalChars = cappedFrames.reduce((sum, f) => sum + f.length, 0);
  if (totalChars > 6800000) {
    throw new Error('Extracted video exceeds maximum compressed size. Please try a shorter/smaller clip.');
  }

  user.customBackgroundVideo = {
    frames: cappedFrames,
    frameCount: cappedFrames.length,
    fps: 30,
    updatedAt: now
  };
  user.customBgUpdatedAt = now;
  user.cosmeticsVersion = (Number(user.cosmeticsVersion) || 0) + 1;
  if (payload.autoEquip !== false) {
    user.selectedBackground = 'bg_custom_video';
  }
  logDatabaseEvent(
    'CUSTOM_BG_UPLOAD',
    user.username,
    `🎬 ${user.username} uploaded a 30 FPS Custom Video Background (${cappedFrames.length} frames)!`
  );
  saveDatabase(false);
  return {
    ok: true,
    mediaType: 'video',
    frameCount: cappedFrames.length,
    selectedBackground: user.selectedBackground,
    customBackgroundVideo: user.customBackgroundVideo,
    customBgUpdatedAt: user.customBgUpdatedAt
  };
}

function ensureBanRegistry() {
  if (!db.banRegistry || typeof db.banRegistry !== 'object') {
    db.banRegistry = { groups: {} };
  }
  if (!db.banRegistry.groups || typeof db.banRegistry.groups !== 'object') {
    db.banRegistry.groups = {};
  }
  return db.banRegistry;
}

/**
 * Checks if a request/client/account belongs to an active Ban Group
 * (via HttpOnly ban token, accepted cookieId, persistent browser deviceId, or browser account history).
 * Strictly exempts MeDonut Admin and ignores shared WiFi/IP or shared laptop hardware specs.
 */
function checkBanForSignals(clientInfo = {}, extraUsernameKey = null, reqBanToken = '') {
  const cleanExtraKey = (typeof extraUsernameKey === 'string' && extraUsernameKey.trim())
    ? extraUsernameKey.trim().toLowerCase()
    : '';
  if (cleanExtraKey === 'medonut') {
    return { banned: false };
  }

  const registry = ensureBanRegistry();
  const cookieId = typeof clientInfo.cookieId === 'string' ? clientInfo.cookieId.trim() : '';
  const deviceId = typeof clientInfo.deviceId === 'string' ? clientInfo.deviceId.trim() : '';
  const banToken = typeof reqBanToken === 'string' ? reqBanToken.trim() : '';
  const known = Array.isArray(clientInfo.knownAccounts)
    ? clientInfo.knownAccounts.map(n => String(n || '').trim().toLowerCase()).filter(k => k && k !== 'medonut')
    : [];

  // Direct account ban flag check
  if (cleanExtraKey && db.users && db.users[cleanExtraKey] && db.users[cleanExtraKey].banned) {
    const u = db.users[cleanExtraKey];
    const bInfo = u.banInfo || {};
    const grp = (bInfo.banId && registry.groups[bInfo.banId]) || null;
    if (!grp || grp.active !== false) {
      return {
        banned: true,
        matchedBy: 'account',
        banId: bInfo.banId || (grp && grp.id) || 'banned',
        banToken: (grp && Array.isArray(grp.banTokens) && grp.banTokens[0]) || '',
        reason: bInfo.reason || (grp && grp.reason) || 'Banned by Administrator.',
        bannedAt: bInfo.bannedAt || (grp && grp.bannedAt) || Date.now(),
        readableAt: bInfo.readableAt || (grp && grp.readableAt) || '',
        rootUsername: bInfo.rootUsername || u.username
      };
    }
  }

  for (const grp of Object.values(registry.groups)) {
    if (!grp || grp.active === false) continue;
    const gUsers = Array.isArray(grp.usernames) ? grp.usernames : [];
    const gCookies = Array.isArray(grp.cookieIds) ? grp.cookieIds : [];
    const gDevices = Array.isArray(grp.deviceIds) ? grp.deviceIds : [];
    const gTokens = Array.isArray(grp.banTokens) ? grp.banTokens : [];

    let matchedBy = '';
    if (banToken && gTokens.includes(banToken)) matchedBy = 'ban_token';
    else if (cookieId && gCookies.includes(cookieId)) matchedBy = 'cookie_id';
    else if (deviceId && gDevices.includes(deviceId)) matchedBy = 'device_id';
    else if (cleanExtraKey && gUsers.includes(cleanExtraKey)) matchedBy = 'account';
    else if (known.some(k => gUsers.includes(k))) matchedBy = 'known_account_history';

    if (matchedBy) {
      let dirty = false;
      if (cookieId && !gCookies.includes(cookieId)) {
        grp.cookieIds.unshift(cookieId);
        if (grp.cookieIds.length > 50) grp.cookieIds.length = 50;
        dirty = true;
      }
      if (deviceId && !gDevices.includes(deviceId)) {
        grp.deviceIds.unshift(deviceId);
        if (grp.deviceIds.length > 50) grp.deviceIds.length = 50;
        dirty = true;
      }
      if (dirty) saveDatabase(false);
      return {
        banned: true,
        matchedBy,
        banId: grp.id,
        banToken: gTokens[0] || '',
        reason: grp.reason || 'Banned by Administrator.',
        bannedAt: grp.bannedAt || Date.now(),
        readableAt: grp.readableAt || formatReadableTimestamp(grp.bannedAt || Date.now()),
        rootUsername: grp.rootUsername || gUsers[0] || ''
      };
    }
  }

  return { banned: false };
}

/**
 * Bans a player AND all their confirmed 80%+ alt accounts, plus records persistent browser/cookie/device identifiers
 * to block evasion and prevent creating new accounts. Never affects MeDonut or unrelated schoolmates on same WiFi/PC specs.
 */
function banPlayerAndAltsAdmin(username, options = {}) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const rootKey = cleanName.toLowerCase();
  if (!rootKey || !db.users || !db.users[rootKey]) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }
  if (rootKey === 'medonut') {
    throw new Error('Cannot ban the primary MeDonut admin account.');
  }

  const includeAlts = options.includeAlts !== false;
  const reason = (typeof options.reason === 'string' && options.reason.trim())
    ? options.reason.trim().slice(0, 160)
    : 'Breaking game rules (banned by MeDonut)';

  const targetUser = db.users[rootKey];
  const targetKeys = new Set([rootKey]);
  if (includeAlts) {
    try {
      const altRes = findAltAccountsForUser(targetUser.username);
      if (altRes && Array.isArray(altRes.matches)) {
        for (const m of altRes.matches) {
          const mKey = String(m.usernameKey || m.username || '').toLowerCase();
          if (mKey && mKey !== 'medonut' && db.users[mKey]) {
            targetKeys.add(mKey);
          }
        }
      }
    } catch (_) {}
  }

  const registry = ensureBanRegistry();
  const now = Date.now();
  const readableAt = formatReadableTimestamp(now);
  const banId = 'ban_' + crypto.randomBytes(6).toString('hex');
  const banToken = 'bantok_' + crypto.randomBytes(16).toString('hex');

  const cookieSet = new Set();
  const deviceSet = new Set();
  const bannedDisplayNames = [];

  for (const uk of targetKeys) {
    const u = db.users[uk];
    if (!u || uk === 'medonut') continue;
    u.banned = true;
    u.banInfo = {
      banId,
      reason,
      bannedAt: now,
      readableAt,
      bannedBy: 'MeDonut',
      rootUsername: targetUser.username
    };
    bannedDisplayNames.push(u.username);
    const cList = Array.isArray(u.cookieIds) ? u.cookieIds : (u.lastCookieId ? [u.lastCookieId] : []);
    for (const c of cList) if (c) cookieSet.add(String(c));
    const dList = Array.isArray(u.deviceIds) ? u.deviceIds : (u.lastDeviceId ? [u.lastDeviceId] : []);
    for (const d of dList) if (d) deviceSet.add(String(d));
  }

  registry.groups[banId] = {
    id: banId,
    active: true,
    rootUsername: targetUser.username,
    reason,
    bannedAt: now,
    readableAt,
    bannedBy: 'MeDonut',
    usernames: Array.from(targetKeys),
    cookieIds: Array.from(cookieSet).slice(0, 50),
    deviceIds: Array.from(deviceSet).slice(0, 50),
    banTokens: [banToken]
  };

  let kickedSessions = 0;
  if (db.sessions && typeof db.sessions === 'object') {
    for (const [tok, sess] of Object.entries(db.sessions)) {
      const sKey = sess && (sess.usernameKey || sess.username || '').toLowerCase();
      if (sKey && targetKeys.has(sKey)) {
        delete db.sessions[tok];
        kickedSessions++;
      }
    }
  }

  logDatabaseEvent(
    'PLAYER_BANNED',
    targetUser.username,
    `🔨 MeDonut banned ${bannedDisplayNames.join(', ')} (${bannedDisplayNames.length} account${bannedDisplayNames.length === 1 ? '' : 's'} — blocks new account creation) • Reason: ${reason}`,
    { banId, bannedUsernames: bannedDisplayNames, includeAlts, reason, kickedSessions }
  );
  saveDatabase(false);

  return {
    ok: true,
    banId,
    reason,
    bannedUsernames: bannedDisplayNames,
    kickedSessions
  };
}

/**
 * Unbans a player (and optionally all linked accounts in their ban group) so they and their browser can play again.
 */
function unbanPlayerAdmin(username, options = {}) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  if (!uKey || !db.users || !db.users[uKey]) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }

  const includeAlts = options.includeAlts !== false;
  const registry = ensureBanRegistry();
  const matchedGroupIds = new Set();

  if (db.users[uKey].banInfo && db.users[uKey].banInfo.banId) {
    matchedGroupIds.add(db.users[uKey].banInfo.banId);
  }
  for (const [gid, grp] of Object.entries(registry.groups)) {
    if (!grp || grp.active === false) continue;
    if (Array.isArray(grp.usernames) && grp.usernames.includes(uKey)) {
      matchedGroupIds.add(gid);
    }
  }

  const unbanKeys = new Set([uKey]);
  if (includeAlts) {
    for (const gid of matchedGroupIds) {
      const grp = registry.groups[gid];
      if (grp && Array.isArray(grp.usernames)) {
        grp.usernames.forEach(k => unbanKeys.add(String(k).toLowerCase()));
      }
    }
    for (const [uk, u] of Object.entries(db.users)) {
      if (u && u.banInfo && u.banInfo.banId && matchedGroupIds.has(u.banInfo.banId)) {
        unbanKeys.add(uk);
      }
    }
  }

  const now = Date.now();
  const unbannedNames = [];
  for (const uk of unbanKeys) {
    const u = db.users[uk];
    if (!u) continue;
    if (u.banned || uk === uKey) {
      u.banned = false;
      delete u.banInfo;
      unbannedNames.push(u.username);
    }
  }

  for (const gid of matchedGroupIds) {
    const grp = registry.groups[gid];
    if (!grp) continue;
    if (includeAlts) {
      grp.active = false;
      grp.unbannedAt = now;
    } else {
      grp.usernames = (grp.usernames || []).filter(k => !unbanKeys.has(k));
      if (grp.usernames.length === 0) {
        grp.active = false;
        grp.unbannedAt = now;
      }
    }
  }

  logDatabaseEvent(
    'PLAYER_UNBANNED',
    db.users[uKey].username,
    `✅ MeDonut unbanned ${unbannedNames.join(', ')} (${unbannedNames.length} account${unbannedNames.length === 1 ? '' : 's'} restored)`,
    { unbannedUsernames: unbannedNames, includeAlts }
  );
  saveDatabase(false);

  return {
    ok: true,
    unbannedUsernames: unbannedNames
  };
}

/**
 * Ranks an account to select the best/most-played primary account in a cluster:
 * 1) Higher weighted highscores (Easy 1x + Med 2x + Hard 3x) & highest single best
 * 2) Higher Ranked Duel ELO
 * 3) Most total playtime/activity (duel matches, career runs, login count)
 */
function scoreUserAccountPriority(user) {
  if (!user) return 0;
  const rec = user.records || {};
  const e = Number(rec.easy) || 0;
  const m = Number(rec.medium) || 0;
  const h = Number(rec.hard) || 0;
  const ext = Number(rec.extreme) || 0;
  const weightedHigh = e + m * 2 + h * 3 + ext * 5;
  const maxSingle = Math.max(e, m, h, ext);
  const elo = typeof user.duelElo === 'number' && !Number.isNaN(user.duelElo) ? user.duelElo : 1000;
  const duelMatches = Number(user.duelMatches) || 0;
  const careerRuns = Number(user.careerStats && user.careerStats.totalRuns) || 0;
  const logins = Number(user.loginCount) || 0;
  const playScore = duelMatches * 4 + careerRuns + logins;

  return (weightedHigh * 1000000) + (maxSingle * 50000) + (elo * 100) + Math.min(99999, playScore);
}

function compareUserAccountsByPriority(a, b) {
  const aIsAdmin = String(a.username || '').toLowerCase() === 'medonut';
  const bIsAdmin = String(b.username || '').toLowerCase() === 'medonut';
  if (aIsAdmin !== bIsAdmin) return aIsAdmin ? -1 : 1;

  const aBan = Boolean(a.banned);
  const bBan = Boolean(b.banned);
  if (aBan !== bBan) return aBan ? 1 : -1;

  const sDiff = scoreUserAccountPriority(b) - scoreUserAccountPriority(a);
  if (sDiff !== 0) return sDiff;

  const logDiff = (Number(b.lastLoginAt) || 0) - (Number(a.lastLoginAt) || 0);
  if (logDiff !== 0) return logDiff;

  return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
}

function getDefaultMaxAccountsLimit() {
  const raw = Number(db && db.adminSettings && db.adminSettings.defaultMaxAccounts);
  return (Number.isFinite(raw) && raw >= 1) ? Math.min(50, Math.floor(raw)) : 5;
}

function resolveClusterEffectiveLimit(memberUsers) {
  let chosenLimit = null;
  let chosenUpdatedAt = -1;
  for (const u of memberUsers) {
    if (!u || typeof u.maxAccounts !== 'number' || !Number.isFinite(u.maxAccounts) || u.maxAccounts < 1) continue;
    const updAt = Number(u.maxAccountsUpdatedAt) || 0;
    if (updAt > chosenUpdatedAt || (updAt === chosenUpdatedAt && (chosenLimit === null || u.maxAccounts < chosenLimit))) {
      chosenLimit = Math.min(50, Math.floor(u.maxAccounts));
      chosenUpdatedAt = updAt;
    }
  }
  return chosenLimit !== null ? chosenLimit : getDefaultMaxAccountsLimit();
}

function enforceAllClusterAccountLimits(forensicCtx = null) {
  if (!db || !db.users || typeof db.users !== 'object') return;
  const ctx = forensicCtx || buildAltForensicContext(db.users);
  const clusters = new Map(); // clusterKey -> User[]

  for (const [uKey, u] of Object.entries(db.users)) {
    if (!u || !u.username) continue;
    const low = String(u.username || uKey).toLowerCase();
    const cid = ctx.browserClusterId ? ctx.browserClusterId.get(low) : null;
    const cKey = cid ? `cluster_${cid}` : `single_${low}`;
    if (!clusters.has(cKey)) clusters.set(cKey, []);
    clusters.get(cKey).push(u);
  }

  const nowSuspendedKeys = new Set();
  for (const members of clusters.values()) {
    const nonAdmin = members.filter(m => String(m.username).toLowerCase() !== 'medonut');
    const sortedAll = members.slice().sort(compareUserAccountsByPriority);
    const sortedNonAdmin = nonAdmin.slice().sort(compareUserAccountsByPriority);
    const effectiveLimit = resolveClusterEffectiveLimit(members);
    const primaryUser = sortedNonAdmin[0] || sortedAll[0] || null;
    const primaryName = primaryUser ? primaryUser.username : '';

    for (const u of members) {
      const low = String(u.username).toLowerCase();
      if (low === 'medonut') {
        u.overAccountLimit = false;
        u.isPrimaryBestAccount = true;
        u.primaryBestUsername = u.username;
        u.clusterRank = 1;
        u.clusterAccountCount = members.length;
        u.effectiveMaxAccounts = effectiveLimit;
        continue;
      }
      const rankIdx = sortedNonAdmin.indexOf(u);
      const rank = rankIdx >= 0 ? (rankIdx + 1) : 1;
      const isOver = rank > effectiveLimit;
      u.overAccountLimit = isOver;
      u.isPrimaryBestAccount = rank === 1;
      u.primaryBestUsername = primaryName;
      u.clusterRank = rank;
      u.clusterAccountCount = nonAdmin.length;
      u.effectiveMaxAccounts = effectiveLimit;
      if (isOver) {
        nowSuspendedKeys.add(low);
      }
    }
  }

  if (nowSuspendedKeys.size > 0 && db.sessions && typeof db.sessions === 'object') {
    for (const [tok, sess] of Object.entries(db.sessions)) {
      if (sess && sess.usernameKey && nowSuspendedKeys.has(String(sess.usernameKey).toLowerCase())) {
        delete db.sessions[tok];
      }
    }
  }
}

function getClusterUsersForClientSignals(clientInfo = {}, extraUserKeys = []) {
  const ctx = buildAltForensicContext(db.users || {});
  const matchedKeys = new Set();
  const cCookie = String(clientInfo.cookieId || '').trim();
  const cDevice = String(clientInfo.deviceId || '').trim();
  const knownLower = new Set(
    (Array.isArray(clientInfo.knownAccounts) ? clientInfo.knownAccounts : [])
      .map(n => String(n || '').trim().toLowerCase())
      .filter(Boolean)
  );
  for (const ek of (Array.isArray(extraUserKeys) ? extraUserKeys : [extraUserKeys])) {
    if (ek) knownLower.add(String(ek).trim().toLowerCase());
  }

  for (const [uKey, u] of Object.entries(db.users || {})) {
    if (!u || !u.username) continue;
    const low = String(u.username || uKey).toLowerCase();
    const uCookies = Array.isArray(u.cookieIds) ? u.cookieIds : (u.lastCookieId ? [u.lastCookieId] : []);
    const uDevices = Array.isArray(u.deviceIds) ? u.deviceIds : (u.lastDeviceId ? [u.lastDeviceId] : []);
    const uLinked = Array.isArray(u.linkedAccounts) ? u.linkedAccounts : [];
    const hit =
      (cCookie && uCookies.includes(cCookie)) ||
      (cDevice && uDevices.includes(cDevice)) ||
      knownLower.has(low) ||
      uLinked.some(lk => knownLower.has(String(lk).toLowerCase()));
    if (hit) matchedKeys.add(low);
  }

  // Transitively expand to whole linked cluster
  const expanded = new Set(matchedKeys);
  const seedClusters = new Set();
  for (const k of matchedKeys) {
    const cid = ctx.browserClusterId ? ctx.browserClusterId.get(k) : null;
    if (cid) seedClusters.add(cid);
  }
  if (seedClusters.size > 0 && ctx.browserClusterId) {
    for (const [uKey, cid] of ctx.browserClusterId.entries()) {
      if (seedClusters.has(cid)) expanded.add(uKey);
    }
  }

  const members = [];
  for (const k of expanded) {
    if (db.users[k]) members.push(db.users[k]);
  }
  members.sort(compareUserAccountsByPriority);
  return members;
}

/**
 * Checks if a browser/person is allowed to register another account under their Account Limit.
 */
function checkAccountRegistrationAllowance(clientInfo = {}) {
  const members = getClusterUsersForClientSignals(clientInfo);
  const nonAdminMembers = members.filter(u => u && String(u.username).toLowerCase() !== 'medonut');
  const effectiveMaxAccounts = resolveClusterEffectiveLimit(members);
  const currentCount = nonAdminMembers.length;
  const primary = nonAdminMembers[0] || members[0] || null;

  if (currentCount >= effectiveMaxAccounts) {
    return {
      allowed: false,
      currentCount,
      effectiveMaxAccounts,
      primaryUsername: primary ? primary.username : ''
    };
  }
  return {
    allowed: true,
    currentCount,
    effectiveMaxAccounts,
    inheritedLimit: members.some(u => typeof u.maxAccounts === 'number' && u.maxAccounts >= 1) ? effectiveMaxAccounts : null,
    primaryUsername: primary ? primary.username : ''
  };
}

/**
 * Allows MeDonut Admin to change how many accounts a player / alt group is allowed to have,
 * storing it in `db.json` and automatically keeping only the best/most-played N account(s) active.
 */
function adminSetUserAccountLimit(username, limitValue) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) {
    throw new Error(`Player "${cleanName}" not found in database.`);
  }
  if (uKey === 'medonut') {
    throw new Error('MeDonut admin account limit cannot be restricted.');
  }

  const useDefault = limitValue === null || limitValue === undefined || limitValue === '' || String(limitValue).toLowerCase() === 'default';
  const cleanLimit = useDefault ? null : Math.max(1, Math.min(50, Math.floor(Number(limitValue) || 1)));
  const now = Date.now();

  const ctx = buildAltForensicContext(db.users);
  const cid = ctx.browserClusterId ? ctx.browserClusterId.get(uKey) : null;
  const affectedUsers = [user];
  if (cid && ctx.browserClusterId) {
    for (const [k, otherCid] of ctx.browserClusterId.entries()) {
      if (otherCid === cid && k !== uKey && db.users[k] && k !== 'medonut') {
        affectedUsers.push(db.users[k]);
      }
    }
  }

  for (const au of affectedUsers) {
    if (cleanLimit === null) {
      delete au.maxAccounts;
      au.maxAccountsUpdatedAt = now;
    } else {
      au.maxAccounts = cleanLimit;
      au.maxAccountsUpdatedAt = now;
    }
  }

  syncAndRebuildOverview();
  enrichOverviewWithClientSignals();

  const effLimit = Number(user.effectiveMaxAccounts) || getDefaultMaxAccountsLimit();
  const overList = affectedUsers.filter(u => u.overAccountLimit).map(u => u.username);
  logDatabaseEvent(
    'ACCOUNT_LIMIT_UPDATED',
    user.username,
    `👥 MeDonut set account limit for ${user.username} (${affectedUsers.length} linked account(s)) to ${cleanLimit === null ? `Default (${effLimit})` : effLimit}${overList.length > 0 ? ` — kept best ${effLimit}, paused: ${overList.join(', ')}` : ''}`,
    { username: user.username, maxAccounts: cleanLimit, effectiveMaxAccounts: effLimit, pausedAlts: overList }
  );
  saveDatabase(true);

  return {
    ok: true,
    username: user.username,
    maxAccounts: cleanLimit,
    effectiveMaxAccounts: effLimit,
    affectedUsernames: affectedUsers.map(u => u.username),
    pausedAlts: overList,
    primaryBestUsername: user.primaryBestUsername || user.username
  };
}

/**
 * Checks whether two Duel participants are the same user or linked alt accounts (80%+ cookie/device/history),
 * strictly ignoring shared school Wi-Fi IP addresses and identical shared laptop hardware specs.
 */
function areUsersAltLinked(uKeyA, uKeyB, clientInfoA = null, clientInfoB = null) {
  const kA = String(uKeyA || '').trim().toLowerCase();
  const kB = String(uKeyB || '').trim().toLowerCase();
  if (kA && kB && kA === kB) {
    return { isAlt: true, reason: 'Same account cannot duel itself' };
  }

  const userA = kA && db.users ? db.users[kA] : null;
  const userB = kB && db.users ? db.users[kB] : null;

  if (userA && userB) {
    const ctx = buildAltForensicContext(db.users);
    const cA = ctx.browserClusterId ? ctx.browserClusterId.get(kA) : null;
    const cB = ctx.browserClusterId ? ctx.browserClusterId.get(kB) : null;
    if (cA && cB && cA === cB) {
      return { isAlt: true, reason: 'Confirmed Alt Cluster (Cookie / Browser ID / Account History)' };
    }
  }

  const collectSignals = (usr, info, selfKey) => {
    const cookies = new Set(Array.isArray(usr && usr.cookieIds) ? usr.cookieIds : ((usr && usr.lastCookieId) ? [usr.lastCookieId] : []));
    const devices = new Set(Array.isArray(usr && usr.deviceIds) ? usr.deviceIds : ((usr && usr.lastDeviceId) ? [usr.lastDeviceId] : []));
    const known = new Set((Array.isArray(usr && usr.linkedAccounts) ? usr.linkedAccounts : []).map(x => String(x).toLowerCase()));
    if (selfKey) known.add(selfKey);
    if (info && info.cookieId) cookies.add(String(info.cookieId).trim());
    if (info && info.deviceId) devices.add(String(info.deviceId).trim());
    if (info && Array.isArray(info.knownAccounts)) {
      info.knownAccounts.forEach(x => {
        const clean = String(x || '').trim().toLowerCase();
        if (clean) known.add(clean);
      });
    }
    return { cookies, devices, known };
  };

  const sA = collectSignals(userA, clientInfoA, kA);
  const sB = collectSignals(userB, clientInfoB, kB);

  for (const ck of sA.cookies) {
    if (ck && sB.cookies.has(ck)) {
      return { isAlt: true, reason: 'Same Browser Cookie ID' };
    }
  }
  for (const dev of sA.devices) {
    if (dev && sB.devices.has(dev)) {
      return { isAlt: true, reason: 'Same Browser Device ID' };
    }
  }
  if ((kB && sA.known.has(kB)) || (kA && sB.known.has(kA))) {
    return { isAlt: true, reason: 'Same Browser Account History' };
  }
  for (const acct of sA.known) {
    if (acct && acct !== 'guestpilot' && sB.known.has(acct)) {
      return { isAlt: true, reason: 'Shared Browser Known Accounts' };
    }
  }

  return { isAlt: false, reason: '' };
}

// ============================================================================
// GLOBAL BROADCAST ANNOUNCEMENTS, COIN GIVEAWAYS & PLAYER FEEDBACK
// ============================================================================
function createGlobalAnnouncementAdmin(author, rawText, extra = {}) {
  const cleanText = String(rawText || '').trim().slice(0, 280);
  if (!cleanText) {
    throw new Error('Global message cannot be empty.');
  }
  const now = Date.now();
  if (!Array.isArray(db.globalAnnouncements)) db.globalAnnouncements = [];
  const ann = {
    id: 'ann_' + now + '_' + crypto.randomBytes(4).toString('hex'),
    type: extra.type || 'global',
    title: extra.title || '📢 GLOBAL MESSAGE FROM MEDONUT',
    text: cleanText,
    author: author || 'MeDonut',
    createdAt: now,
    ...extra
  };
  db.globalAnnouncements.push(ann);
  if (db.globalAnnouncements.length > 40) {
    db.globalAnnouncements = db.globalAnnouncements.slice(-40);
  }
  if (!extra.skipChatMirror) {
    addChatMessage({
      type: 'system',
      subtype: ann.type === 'global' ? 'global_broadcast' : ann.type,
      tagLabel: ann.type === 'global' ? '📢 GLOBAL ANNOUNCEMENT' : (ann.title || '🎁 GIVEAWAY'),
      username: ann.author,
      avatar: ann.type === 'global' ? '📢' : '🎁',
      text: cleanText
    });
  }
  logDatabaseEvent('GLOBAL_ANNOUNCEMENT', ann.author, `${ann.title}: ${cleanText}`, { id: ann.id, type: ann.type });
  saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true });
  return ann;
}

function getRecentGlobalAnnouncements(sinceMs = 0) {
  if (!Array.isArray(db.globalAnnouncements)) return [];
  const cutoff = Math.max(Number(sinceMs) || 0, Date.now() - 24 * 3600 * 1000);
  return db.globalAnnouncements.filter(a => a && a.id && (Number(a.createdAt) || 0) > cutoff).slice(-15);
}

function createCoinGiveawayAdmin(host, { totalCoins, winnerCount, durationSec }) {
  const cleanTotal = Math.max(1, Math.min(100000000, Math.floor(Number(totalCoins) || 0)));
  const cleanWinners = Math.max(1, Math.min(50, Math.floor(Number(winnerCount) || 1)));
  // Integer floor split — strictly removes any decimals! (e.g. 10000 / 2 = 5000, 10000 / 3 = 3333)
  const coinsPerWinner = Math.floor(cleanTotal / cleanWinners);
  if (coinsPerWinner < 1) {
    throw new Error('Total coins must be at least equal to the number of winners (minimum 1 coin per winner).');
  }
  const cleanDurationSec = Math.max(10, Math.min(86400, Math.floor(Number(durationSec) || 60)));
  const now = Date.now();
  const endsAt = now + cleanDurationSec * 1000;

  if (!Array.isArray(db.giveaways)) db.giveaways = [];
  const giveaway = {
    id: 'gw_' + now + '_' + crypto.randomBytes(4).toString('hex'),
    host: host || 'MeDonut',
    totalCoins: cleanTotal,
    winnerCount: cleanWinners,
    coinsPerWinner,
    durationSec: cleanDurationSec,
    createdAt: now,
    endsAt,
    status: 'active',
    entrants: [],
    winners: []
  };
  db.giveaways.push(giveaway);
  if (db.giveaways.length > 50) {
    db.giveaways = db.giveaways.slice(-50);
  }

  const durText = cleanDurationSec >= 60
    ? `${Math.floor(cleanDurationSec / 60)}m${cleanDurationSec % 60 ? ' ' + (cleanDurationSec % 60) + 's' : ''}`
    : `${cleanDurationSec}s`;
  const annText = `${giveaway.host} is giving away ${cleanTotal.toLocaleString('en-US')} 🪙 Coins! ${cleanWinners} winner${cleanWinners === 1 ? '' : 's'} will each receive ${coinsPerWinner.toLocaleString('en-US')} 🪙 (${durText})!`;

  const announcement = createGlobalAnnouncementAdmin(giveaway.host, annText, {
    type: 'giveaway_start',
    title: '🎁 LIVE COIN GIVEAWAY!',
    giveawayId: giveaway.id,
    totalCoins: cleanTotal,
    winnerCount: cleanWinners,
    coinsPerWinner,
    durationSec: cleanDurationSec,
    endsAt
  });
  return { giveaway, announcement };
}

function enterCoinGiveaway(giveawayId, user) {
  if (!user || !user.username) {
    throw new Error('You must be logged in to enter giveaways.');
  }
  if (user.banned) {
    throw new Error('Banned accounts cannot enter giveaways.');
  }
  settleExpiredGiveaways(Date.now());
  if (!Array.isArray(db.giveaways)) db.giveaways = [];
  const gw = db.giveaways.find(g => g && g.id === giveawayId);
  if (!gw) {
    throw new Error('Giveaway not found.');
  }
  if (gw.status !== 'active' || Date.now() >= gw.endsAt) {
    throw new Error('This giveaway has already ended!');
  }
  if (!Array.isArray(gw.entrants)) gw.entrants = [];
  const uLower = user.username.toLowerCase();
  const alreadyIn = gw.entrants.some(name => String(name || '').toLowerCase() === uLower);
  if (!alreadyIn) {
    gw.entrants.push(user.username);
    saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true });
  }
  return {
    id: gw.id,
    alreadyEntered: alreadyIn,
    entrantsCount: gw.entrants.length,
    endsAt: gw.endsAt,
    coinsPerWinner: gw.coinsPerWinner,
    totalCoins: gw.totalCoins,
    winnerCount: gw.winnerCount
  };
}

function settleExpiredGiveaways(nowMs = Date.now(), opts = {}) {
  if (!db || !Array.isArray(db.giveaways) || db.giveaways.length === 0) return 0;
  let settledCount = 0;

  for (const gw of db.giveaways) {
    if (!gw || gw.status !== 'active') continue;
    if (nowMs < (Number(gw.endsAt) || 0)) continue;

    gw.status = 'ended';
    gw.endedAt = nowMs;
    settledCount += 1;

    // Filter unique valid non-banned accounts
    const seen = new Set();
    const eligible = [];
    for (const rawName of (Array.isArray(gw.entrants) ? gw.entrants : [])) {
      const k = String(rawName || '').toLowerCase();
      if (!k || seen.has(k)) continue;
      const u = db.users && db.users[k];
      if (!u || u.banned) continue;
      seen.add(k);
      eligible.push(u);
    }

    // Unbiased cryptographic Fisher-Yates shuffle (explicit 2-arg randomInt + WebCrypto rejection-sampling fallback)
    const secureRandomInt = (maxExclusive) => {
      if (maxExclusive <= 1) return 0;
      if (crypto && typeof crypto.randomInt === 'function') {
        return crypto.randomInt(0, maxExclusive);
      }
      if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
        const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
        const buf = new Uint32Array(1);
        let val = 0;
        do {
          globalThis.crypto.getRandomValues(buf);
          val = buf[0];
        } while (val >= limit);
        return val % maxExclusive;
      }
      return Math.floor(Math.random() * maxExclusive);
    };
    for (let i = eligible.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      const tmp = eligible[i];
      eligible[i] = eligible[j];
      eligible[j] = tmp;
    }

    const pickCount = Math.min(Math.max(1, Math.floor(Number(gw.winnerCount) || 1)), eligible.length);
    const payout = Math.max(0, Math.floor(Number(gw.coinsPerWinner) || 0));
    const winners = [];

    for (let i = 0; i < pickCount; i++) {
      const winUser = eligible[i];
      winUser.duelCoins = Math.max(0, Math.floor(Number(winUser.duelCoins) || 0)) + payout;
      winners.push(winUser.username);
    }
    gw.winners = winners;

    const endText = winners.length > 0
      ? `🎉 Giveaway Ended (${eligible.length} entrant${eligible.length === 1 ? '' : 's'})! Winner${winners.length === 1 ? '' : 's'}: ${winners.join(', ')} — each won ${payout.toLocaleString('en-US')} 🪙 Coins!`
      : `🎁 Giveaway (${Number(gw.totalCoins || 0).toLocaleString('en-US')} 🪙) ended with 0 entrants.`;

    // Announce giveaway winners in Live Chat ONLY (no top-of-screen popup)
    addChatMessage({
      type: 'system',
      subtype: 'giveaway_end',
      tagLabel: '🎉 GIVEAWAY WINNERS',
      username: gw.host || 'MeDonut',
      avatar: '🎉',
      text: endText
    });

    logDatabaseEvent('GIVEAWAY_ENDED', gw.host || 'MeDonut', endText, {
      giveawayId: gw.id,
      winners,
      coinsPerWinner: payout,
      entrantsCount: eligible.length
    });
  }

  if (settledCount > 0 && opts.save !== false) {
    saveDatabase(false, { skipOverviewSync: false, keepLeaderboardCache: true });
  }
  return settledCount;
}

function getActiveGiveawaysForClient(usernameKey = '') {
  settleExpiredGiveaways(Date.now());
  if (!Array.isArray(db.giveaways)) return [];
  const uLower = String(usernameKey || '').toLowerCase();
  const now = Date.now();
  return db.giveaways
    .filter(g => g && g.status === 'active' && (Number(g.endsAt) || 0) > now)
    .map(g => ({
      id: g.id,
      host: g.host || 'MeDonut',
      totalCoins: Math.floor(Number(g.totalCoins) || 0),
      winnerCount: Math.floor(Number(g.winnerCount) || 1),
      coinsPerWinner: Math.floor(Number(g.coinsPerWinner) || 0),
      endsAt: g.endsAt,
      remainingMs: Math.max(0, g.endsAt - now),
      entrantsCount: Array.isArray(g.entrants) ? g.entrants.length : 0,
      hasEntered: Boolean(uLower && Array.isArray(g.entrants) && g.entrants.some(n => String(n || '').toLowerCase() === uLower))
    }));
}

function addFeedbackSubmission({ username, category, message }) {
  const cleanMsg = String(message || '').trim().slice(0, 600);
  if (!cleanMsg || cleanMsg.length < 3) {
    throw new Error('Please write at least 3 characters of feedback or an update suggestion.');
  }
  const allowedCats = ['new_game', 'suggestion', 'bug', 'feedback'];
  const cleanCat = allowedCats.includes(String(category || '').toLowerCase())
    ? String(category).toLowerCase()
    : 'suggestion';
  const cleanUser = String(username || 'Guest').trim().slice(0, 32) || 'Guest';
  const now = Date.now();
  if (!Array.isArray(db.feedbackSubmissions)) db.feedbackSubmissions = [];
  const item = {
    id: 'fb_' + now + '_' + crypto.randomBytes(4).toString('hex'),
    username: cleanUser,
    category: cleanCat,
    message: cleanMsg,
    createdAt: now,
    readableTime: formatReadableTimestamp(now)
  };
  db.feedbackSubmissions.unshift(item);
  if (db.feedbackSubmissions.length > DB_RETENTION_LIMITS.maxFeedbackSubmissions) {
    db.feedbackSubmissions = db.feedbackSubmissions.slice(0, DB_RETENTION_LIMITS.maxFeedbackSubmissions);
  }
  logDatabaseEvent('FEEDBACK_SUBMITTED', cleanUser, `💡 New ${cleanCat} from ${cleanUser}: "${cleanMsg.slice(0, 90)}"`, { id: item.id, category: cleanCat });
  saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true });
  return item;
}

function getFeedbackSubmissions() {
  return Array.isArray(db.feedbackSubmissions) ? db.feedbackSubmissions.slice(0, DB_RETENTION_LIMITS.maxFeedbackSubmissions) : [];
}

function deleteFeedbackSubmissionAdmin(id) {
  if (!id || !Array.isArray(db.feedbackSubmissions)) {
    return { deleted: false };
  }
  const idx = db.feedbackSubmissions.findIndex(f => f && f.id === id);
  if (idx === -1) {
    return { deleted: false };
  }
  const [removed] = db.feedbackSubmissions.splice(idx, 1);
  logDatabaseEvent('FEEDBACK_DELETED', 'MeDonut', `🗑️ Deleted feedback from ${removed.username}: "${String(removed.message || '').slice(0, 70)}"`, { id });
  saveDatabase(false, { skipOverviewSync: true, keepLeaderboardCache: true });
  return { deleted: true, removed };
}

function adminSetExtremeAccess(username, granted) {
  const cleanName = typeof username === 'string' ? username.trim() : '';
  const uKey = cleanName.toLowerCase();
  const user = db.users && db.users[uKey];
  if (!user) throw new Error(`Player "${username}" not found.`);
  user.extremeAccessGranted = Boolean(granted);
  logDatabaseEvent(
    user.extremeAccessGranted ? 'EXTREME_ACCESS_GRANTED' : 'EXTREME_ACCESS_REVOKED',
    user.username,
    user.extremeAccessGranted
      ? `⚡ Admin MeDonut granted Extreme Mode access to ${user.username}!`
      : `🔒 Admin MeDonut revoked granted Extreme Mode access for ${user.username}.`,
    { extremeAccessGranted: user.extremeAccessGranted }
  );
  saveDatabase(false);
  return db.playerRecordsOverview[user.username];
}

/**
 * Safely merges (default) or replaces database state from an exported `db.json` snapshot.
 * Designed for zero-data-loss recovery & migration from Render or local backups into Cloudflare SQLite.
 * In 'merge' mode:
 *  - Union of all users, runs, duel high scores/history, chat, giveaways, feedback, sessions, and skins
 *  - Monotonic MAX for records (easy/medium/hard/extreme), duelCoins, careerStats, and quest progress
 *  - Union of unlockedBackgrounds, grantedSkins, unlockedLeaderboardSkins, and leaderboardSkinLedger
 *  - Keeps newest non-null custom background media
 */
function mergeDatabaseSnapshotAdmin(incomingRaw, opts = {}) {
  const mode = (opts && opts.mode === 'replace') ? 'replace' : 'merge';
  const incoming = (incomingRaw && incomingRaw.snapshot && typeof incomingRaw.snapshot === 'object')
    ? incomingRaw.snapshot
    : incomingRaw;

  if (!incoming || typeof incoming !== 'object' || !incoming.users || typeof incoming.users !== 'object') {
    throw new Error('Invalid database snapshot: missing "users" object.');
  }

  const usersBefore = Object.keys(db.users || {}).length;
  const countAllRuns = () => ALL_MODES.reduce((sum, m) => sum + ((db.runs && Array.isArray(db.runs[m])) ? db.runs[m].length : 0), 0);
  const runsBefore = countAllRuns();

  if (mode === 'replace') {
    const cloned = JSON.parse(JSON.stringify(incoming));
    if (!cloned.runs || typeof cloned.runs !== 'object') cloned.runs = { easy: [], medium: [], hard: [], extreme: [] };
    ALL_MODES.forEach(m => { if (!Array.isArray(cloned.runs[m])) cloned.runs[m] = []; });
    db = {
      databaseStatus: cloned.databaseStatus || {},
      playerRecordsOverview: cloned.playerRecordsOverview || {},
      activityFeed: Array.isArray(cloned.activityFeed) ? cloned.activityFeed : [],
      loginHistory: Array.isArray(cloned.loginHistory) ? cloned.loginHistory : [],
      adminSettings: (cloned.adminSettings && typeof cloned.adminSettings === 'object') ? cloned.adminSettings : (db.adminSettings || {}),
      banRegistry: (cloned.banRegistry && typeof cloned.banRegistry === 'object' && typeof cloned.banRegistry.groups === 'object')
        ? cloned.banRegistry : { groups: {} },
      leaderboardSkinLedger: (cloned.leaderboardSkinLedger && typeof cloned.leaderboardSkinLedger === 'object')
        ? cloned.leaderboardSkinLedger : null,
      globalAnnouncements: Array.isArray(cloned.globalAnnouncements) ? cloned.globalAnnouncements : [],
      giveaways: Array.isArray(cloned.giveaways) ? cloned.giveaways : [],
      feedbackSubmissions: Array.isArray(cloned.feedbackSubmissions) ? cloned.feedbackSubmissions : [],
      users: cloned.users || {},
      runs: cloned.runs,
      duelMatchHighScores: Array.isArray(cloned.duelMatchHighScores) ? cloned.duelMatchHighScores : [],
      duelMatchHistory: Array.isArray(cloned.duelMatchHistory) ? cloned.duelMatchHistory : [],
      sessions: (cloned.sessions && typeof cloned.sessions === 'object') ? cloned.sessions : {},
      chatMessages: Array.isArray(cloned.chatMessages) ? cloned.chatMessages : []
    };
    invalidateLeaderboardCaches();
    syncAndRebuildOverview(false);
    enrichOverviewWithClientSignals();
    logDatabaseEvent('DATABASE_RECOVERY', 'MeDonut', `♻️ Admin restored full database snapshot (${Object.keys(db.users).length} players, ${countAllRuns()} runs).`);
    saveDatabase(true);
    return {
      ok: true,
      mode: 'replace',
      usersBefore,
      usersAfter: Object.keys(db.users).length,
      addedUsers: Math.max(0, Object.keys(db.users).length - usersBefore),
      updatedUsers: Object.keys(db.users).length,
      restoredRecordsCount: 0,
      restoredSkinsCount: 0,
      addedRunsCount: Math.max(0, countAllRuns() - runsBefore),
      totalRuns: countAllRuns(),
      changes: []
    };
  }

  // ---- SAFE ADDITIVE MERGE MODE ----
  const unionStrings = (a, b, limit = 500) => {
    const out = [];
    const seen = new Set();
    for (const list of [a, b]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const s = typeof item === 'string' ? item.trim() : '';
        if (s && !seen.has(s)) {
          seen.add(s);
          out.push(s);
          if (out.length >= limit) return out;
        }
      }
    }
    return out;
  };

  let addedUsers = 0;
  let updatedUsers = 0;
  let restoredRecordsCount = 0;
  let restoredSkinsCount = 0;
  const changes = [];

  if (!db.users || typeof db.users !== 'object') db.users = {};
  for (const [rawKey, incUser] of Object.entries(incoming.users)) {
    if (!incUser || typeof incUser !== 'object' || !incUser.username) continue;
    const uKey = String(rawKey || incUser.username).toLowerCase();
    const curUser = db.users[uKey];

    if (!curUser) {
      db.users[uKey] = JSON.parse(JSON.stringify(incUser));
      addedUsers++;
      const r = incUser.records || {};
      changes.push(`+ Restored player "${incUser.username}" (E:${r.easy || 0} M:${r.medium || 0} H:${r.hard || 0} X:${r.extreme || 0}, BGs:${(incUser.unlockedBackgrounds || []).length}, Granted:${(incUser.grantedSkins || []).length})`);
      continue;
    }

    let userTouched = false;
    const userDiffNotes = [];

    // 1. Best records: take MAX per mode
    if (!curUser.records || typeof curUser.records !== 'object') {
      curUser.records = { easy: 0, medium: 0, hard: 0, extreme: 0 };
    }
    const incRec = incUser.records || {};
    for (const m of ALL_MODES) {
      const curVal = Math.max(0, Math.floor(Number(curUser.records[m]) || 0));
      const incVal = Math.max(0, Math.floor(Number(incRec[m]) || 0));
      if (incVal > curVal) {
        curUser.records[m] = incVal;
        restoredRecordsCount++;
        userTouched = true;
        userDiffNotes.push(`${m.toUpperCase()} ${curVal}→${incVal}`);
      }
    }

    // 2. Skins: union of unlockedBackgrounds, grantedSkins, unlockedLeaderboardSkins
    const prevBgs = Array.isArray(curUser.unlockedBackgrounds) ? curUser.unlockedBackgrounds : [];
    const mergedBgs = unionStrings(prevBgs, incUser.unlockedBackgrounds, 200);
    if (mergedBgs.length > prevBgs.length) {
      const gained = mergedBgs.length - prevBgs.length;
      curUser.unlockedBackgrounds = mergedBgs;
      restoredSkinsCount += gained;
      userTouched = true;
      userDiffNotes.push(`+${gained} bg skin(s)`);
    }

    const prevGranted = Array.isArray(curUser.grantedSkins) ? curUser.grantedSkins : [];
    const mergedGranted = unionStrings(prevGranted, incUser.grantedSkins, 300);
    if (mergedGranted.length > prevGranted.length) {
      const gained = mergedGranted.length - prevGranted.length;
      curUser.grantedSkins = mergedGranted;
      restoredSkinsCount += gained;
      userTouched = true;
      userDiffNotes.push(`+${gained} granted skin(s)`);
    }

    const prevLbSkins = Array.isArray(curUser.unlockedLeaderboardSkins) ? curUser.unlockedLeaderboardSkins : [];
    const mergedLbSkins = unionStrings(prevLbSkins, incUser.unlockedLeaderboardSkins, 100);
    if (mergedLbSkins.length > prevLbSkins.length) {
      const gained = mergedLbSkins.length - prevLbSkins.length;
      curUser.unlockedLeaderboardSkins = mergedLbSkins;
      restoredSkinsCount += gained;
      userTouched = true;
      userDiffNotes.push(`+${gained} LB skin(s)`);
    }

    // 3. Quest & Career progression (Pokémon & Meme quest skins!)
    const prevQuestCount = curUser.trollQuests && curUser.trollQuests.unlockedIds
      ? Object.values(curUser.trollQuests.unlockedIds).filter(Boolean).length : 0;
    if (mergeUserProgressionData(curUser, incUser, false)) {
      userTouched = true;
      const newQuestCount = curUser.trollQuests && curUser.trollQuests.unlockedIds
        ? Object.values(curUser.trollQuests.unlockedIds).filter(Boolean).length : 0;
      if (newQuestCount > prevQuestCount) {
        const gainedQ = newQuestCount - prevQuestCount;
        restoredSkinsCount += gainedQ;
        userDiffNotes.push(`+${gainedQ} quest skin(s)`);
      }
    }

    // 4. Extreme access grant
    if (incUser.extremeAccessGranted && !curUser.extremeAccessGranted) {
      curUser.extremeAccessGranted = true;
      userTouched = true;
      userDiffNotes.push('+Extreme grant');
    }

    // 5. Duel Coins, ELO & Match counters
    const curCoins = Math.max(0, Math.floor(Number(curUser.duelCoins) || 0));
    const incCoins = Math.max(0, Math.floor(Number(incUser.duelCoins) || 0));
    if (incCoins > curCoins) {
      curUser.duelCoins = incCoins;
      userTouched = true;
      userDiffNotes.push(`coins ${curCoins}→${incCoins}`);
    }
    const curMatches = Math.max(0, Math.floor(Number(curUser.duelMatches) || 0));
    const incMatches = Math.max(0, Math.floor(Number(incUser.duelMatches) || 0));
    if (incMatches > curMatches) {
      curUser.duelMatches = incMatches;
      curUser.duelWins = Math.max(Math.floor(Number(curUser.duelWins) || 0), Math.floor(Number(incUser.duelWins) || 0));
      curUser.duelLosses = Math.max(Math.floor(Number(curUser.duelLosses) || 0), Math.floor(Number(incUser.duelLosses) || 0));
      if (Number.isFinite(Number(incUser.duelElo))) {
        curUser.duelElo = Math.round(Number(incUser.duelElo));
      }
      userTouched = true;
      userDiffNotes.push(`duels ${curMatches}→${incMatches}`);
    }
    const cur2v2Matches = Math.max(0, Math.floor(Number(curUser.duel2v2Matches) || 0));
    const inc2v2Matches = Math.max(0, Math.floor(Number(incUser.duel2v2Matches) || 0));
    if (inc2v2Matches > cur2v2Matches) {
      curUser.duel2v2Matches = inc2v2Matches;
      curUser.duel2v2Wins = Math.max(Math.floor(Number(curUser.duel2v2Wins) || 0), Math.floor(Number(incUser.duel2v2Wins) || 0));
      curUser.duel2v2Losses = Math.max(Math.floor(Number(curUser.duel2v2Losses) || 0), Math.floor(Number(incUser.duel2v2Losses) || 0));
      curUser.duel2v2Draws = Math.max(Math.floor(Number(curUser.duel2v2Draws) || 0), Math.floor(Number(incUser.duel2v2Draws) || 0));
      if (Number.isFinite(Number(incUser.duel2v2Elo))) {
        curUser.duel2v2Elo = Math.round(Number(incUser.duel2v2Elo));
      }
      userTouched = true;
      userDiffNotes.push(`2v2 duels ${cur2v2Matches}→${inc2v2Matches}`);
    }

    // 6. Custom background media (keep newest non-null!)
    const curMediaTs = Number(curUser.customBgUpdatedAt) || 0;
    const incMediaTs = Number(incUser.customBgUpdatedAt) || 0;
    const incHasValidMedia = (v) => Boolean(v && v !== '__mediaFile__');
    if (incHasValidMedia(incUser.customBackgroundDrawing) && (!incHasValidMedia(curUser.customBackgroundDrawing) || incMediaTs > curMediaTs)) {
      curUser.customBackgroundDrawing = incUser.customBackgroundDrawing;
      curUser.customBgUpdatedAt = Math.max(curMediaTs, incMediaTs, Date.now());
      userTouched = true;
      userDiffNotes.push('+custom drawing');
    }
    if (incHasValidMedia(incUser.customBackgroundImage) && (!incHasValidMedia(curUser.customBackgroundImage) || incMediaTs > curMediaTs)) {
      curUser.customBackgroundImage = incUser.customBackgroundImage;
      curUser.customBgUpdatedAt = Math.max(curMediaTs, incMediaTs, Date.now());
      userTouched = true;
      userDiffNotes.push('+custom pic');
    }
    if (incHasValidMedia(incUser.customBackgroundVideo) && (!incHasValidMedia(curUser.customBackgroundVideo) || incMediaTs > curMediaTs)) {
      curUser.customBackgroundVideo = incUser.customBackgroundVideo;
      curUser.customBgUpdatedAt = Math.max(curMediaTs, incMediaTs, Date.now());
      userTouched = true;
      userDiffNotes.push('+custom video');
    }

    // 7. Adopt equipped skins if current is still default and incoming is owned
    if ((!curUser.selectedSkin || curUser.selectedSkin === 'classic') && incUser.selectedSkin && incUser.selectedSkin !== 'classic' && isSkinUnlockedForUser(incUser.selectedSkin, curUser)) {
      curUser.selectedSkin = incUser.selectedSkin;
      userTouched = true;
    }
    if ((!curUser.selectedPipeSkin || curUser.selectedPipeSkin === 'classic_pipe') && incUser.selectedPipeSkin && incUser.selectedPipeSkin !== 'classic_pipe' && isSkinUnlockedForUser(incUser.selectedPipeSkin, curUser)) {
      curUser.selectedPipeSkin = incUser.selectedPipeSkin;
      userTouched = true;
    }
    if ((!curUser.selectedBackground || curUser.selectedBackground === 'bg_classic') && incUser.selectedBackground && incUser.selectedBackground !== 'bg_classic' && isSkinUnlockedForUser(incUser.selectedBackground, curUser)) {
      curUser.selectedBackground = incUser.selectedBackground;
      userTouched = true;
    }

    // 8. Activity/client metadata
    curUser.loginCount = Math.max(Number(curUser.loginCount) || 0, Number(incUser.loginCount) || 0);
    curUser.lastLoginAt = Math.max(Number(curUser.lastLoginAt) || 0, Number(incUser.lastLoginAt) || 0);
    curUser.ips = unionStrings(curUser.ips, incUser.ips, 40);
    curUser.deviceIds = unionStrings(curUser.deviceIds, incUser.deviceIds, 40);
    curUser.cookieIds = unionStrings(curUser.cookieIds, incUser.cookieIds, 40);
    curUser.knownAccounts = unionStrings(curUser.knownAccounts, incUser.knownAccounts, 40);
    if (userTouched) {
      curUser.cosmeticsVersion = (Number(curUser.cosmeticsVersion) || 0) + 1;
      curUser.recordsVersion = (Number(curUser.recordsVersion) || 0) + 1;
      updatedUsers++;
      if (userDiffNotes.length > 0) {
        changes.push(`↻ Updated "${curUser.username}": ${userDiffNotes.join(', ')}`);
      }
    }
  }

  // 9. Merge Verified Runs across all 4 modes (deduplicated by id or signature)
  let addedRunsCount = 0;
  if (!db.runs || typeof db.runs !== 'object') db.runs = { easy: [], medium: [], hard: [], extreme: [] };
  for (const m of ALL_MODES) {
    if (!Array.isArray(db.runs[m])) db.runs[m] = [];
    const incList = (incoming.runs && Array.isArray(incoming.runs[m])) ? incoming.runs[m] : [];
    const seenIds = new Set();
    const seenSigs = new Set();
    for (const r of db.runs[m]) {
      if (!r) continue;
      if (r.id) seenIds.add(String(r.id));
      seenSigs.add(`${String(r.username || '').toLowerCase()}|${r.score}|${r.createdAt || 0}`);
    }
    for (const r of incList) {
      if (!r || !r.username) continue;
      const rid = r.id ? String(r.id) : '';
      const sig = `${String(r.username || '').toLowerCase()}|${r.score}|${r.createdAt || 0}`;
      if ((rid && seenIds.has(rid)) || seenSigs.has(sig)) continue;
      db.runs[m].push(JSON.parse(JSON.stringify(r)));
      if (rid) seenIds.add(rid);
      seenSigs.add(sig);
      addedRunsCount++;

      // Ensure user's best score reflects non-hidden recovered runs too
      const uKey = String(r.username).toLowerCase();
      const uObj = db.users[uKey];
      if (uObj && !r.hidden) {
        if (!uObj.records) uObj.records = { easy: 0, medium: 0, hard: 0, extreme: 0 };
        const sc = Math.max(0, Math.floor(Number(r.score) || 0));
        if (sc > (Number(uObj.records[m]) || 0)) {
          uObj.records[m] = sc;
          restoredRecordsCount++;
        }
      }
    }
    db.runs[m].sort((a, b) => (b.score - a.score) || ((a.createdAt || 0) - (b.createdAt || 0)));
  }

  // 10. Merge Duel High Scores & Match History
  if (Array.isArray(incoming.duelMatchHighScores)) {
    if (!Array.isArray(db.duelMatchHighScores)) db.duelMatchHighScores = [];
    const seenD = new Set(db.duelMatchHighScores.map(e => e && (e.id || `${e.username}|${e.points}|${e.createdAt || 0}`)));
    for (const e of incoming.duelMatchHighScores) {
      if (!e || !e.username) continue;
      const k = e.id || `${e.username}|${e.points}|${e.createdAt || 0}`;
      if (!seenD.has(k)) {
        db.duelMatchHighScores.push(JSON.parse(JSON.stringify(e)));
        seenD.add(k);
      }
    }
    db.duelMatchHighScores.sort((a, b) => (b.points - a.points) || ((a.createdAt || 0) - (b.createdAt || 0)));
    db.duelMatchHighScores = db.duelMatchHighScores.slice(0, DB_RETENTION_LIMITS.maxDuelHighScores);
  }
  if (Array.isArray(incoming.duelMatchHistory)) {
    if (!Array.isArray(db.duelMatchHistory)) db.duelMatchHistory = [];
    const seenH = new Set(db.duelMatchHistory.map(h => h && (h.matchId || h.id || `${h.finishedAt || h.createdAt || 0}`)));
    for (const h of incoming.duelMatchHistory) {
      if (!h) continue;
      const k = h.matchId || h.id || `${h.finishedAt || h.createdAt || 0}`;
      if (!seenH.has(k)) {
        db.duelMatchHistory.push(JSON.parse(JSON.stringify(h)));
        seenH.add(k);
      }
    }
    db.duelMatchHistory.sort((a, b) => ((b.finishedAt || b.createdAt || 0) - (a.finishedAt || a.createdAt || 0)));
    db.duelMatchHistory = db.duelMatchHistory.slice(0, DB_RETENTION_LIMITS.maxDuelMatchHistory);
  }

  // 11. Merge Chat, Giveaways, Feedback, Announcements, Sessions & Leaderboard Skin Ledger
  const mergeById = (curArr, incArr, sortKey, limit) => {
    const out = Array.isArray(curArr) ? [...curArr] : [];
    const seen = new Set(out.map(x => x && x.id).filter(Boolean));
    for (const item of (Array.isArray(incArr) ? incArr : [])) {
      if (!item || (item.id && seen.has(item.id))) continue;
      out.push(JSON.parse(JSON.stringify(item)));
      if (item.id) seen.add(item.id);
    }
    if (sortKey) out.sort((a, b) => (Number(b[sortKey]) || 0) - (Number(a[sortKey]) || 0));
    return limit ? out.slice(0, limit) : out;
  };
  db.chatMessages = mergeById(db.chatMessages, incoming.chatMessages, 'createdAt', DB_RETENTION_LIMITS.maxChatMessages);
  db.giveaways = mergeById(db.giveaways, incoming.giveaways, 'createdAt', 100);
  db.feedbackSubmissions = mergeById(db.feedbackSubmissions, incoming.feedbackSubmissions, 'createdAt', DB_RETENTION_LIMITS.maxFeedbackSubmissions);
  db.globalAnnouncements = mergeById(db.globalAnnouncements, incoming.globalAnnouncements, 'createdAt', 50);

  if (incoming.sessions && typeof incoming.sessions === 'object') {
    if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {};
    for (const [tok, sess] of Object.entries(incoming.sessions)) {
      if (tok && sess && !db.sessions[tok]) db.sessions[tok] = JSON.parse(JSON.stringify(sess));
    }
  }
  if (incoming.leaderboardSkinLedger && typeof incoming.leaderboardSkinLedger === 'object') {
    if (!db.leaderboardSkinLedger || typeof db.leaderboardSkinLedger !== 'object') {
      db.leaderboardSkinLedger = JSON.parse(JSON.stringify(incoming.leaderboardSkinLedger));
    } else {
      for (const bucket of ['settledDailyPeriods', 'settledWeeklyPeriods']) {
        if (incoming.leaderboardSkinLedger[bucket] && typeof incoming.leaderboardSkinLedger[bucket] === 'object') {
          if (!db.leaderboardSkinLedger[bucket]) db.leaderboardSkinLedger[bucket] = {};
          for (const [pk, pv] of Object.entries(incoming.leaderboardSkinLedger[bucket])) {
            if (!db.leaderboardSkinLedger[bucket][pk]) {
              db.leaderboardSkinLedger[bucket][pk] = JSON.parse(JSON.stringify(pv));
            }
          }
        }
      }
    }
  }

  invalidateLeaderboardCaches();
  syncAndRebuildOverview(false);
  enrichOverviewWithClientSignals();
  logDatabaseEvent(
    'DATABASE_RECOVERY',
    'MeDonut',
    `🛡️ Merged recovery snapshot: +${addedUsers} players, ${updatedUsers} updated, +${restoredRecordsCount} records, +${restoredSkinsCount} skins, +${addedRunsCount} runs.`
  );
  saveDatabase(true);

  return {
    ok: true,
    mode: 'merge',
    usersBefore,
    usersAfter: Object.keys(db.users).length,
    addedUsers,
    updatedUsers,
    restoredRecordsCount,
    restoredSkinsCount,
    addedRunsCount,
    totalRuns: countAllRuns(),
    changes: changes.slice(0, 120)
  };
}

if (!IS_CF_WORKER) {
  loadDatabase(false);

  const giveawayCheckTimer = setInterval(() => {
    try {
      settleExpiredGiveaways(Date.now());
    } catch (_) {}
  }, 2000);
  if (typeof giveawayCheckTimer.unref === 'function') {
    giveawayCheckTimer.unref();
  }

  const lbPeriodCheckTimer = setInterval(() => {
    try {
      settleCompletedLeaderboardPeriods(Date.now(), { saveOnAward: true });
    } catch (_) {}
  }, 60 * 1000);
  if (typeof lbPeriodCheckTimer.unref === 'function') {
    lbPeriodCheckTimer.unref();
  }
}

module.exports = {
  getDb: () => db,
  getFullDatabaseSnapshot,
  DB_FILE,
  loadDatabase,
  saveDatabase,
  flushPendingSaveSync,
  flushCfDatabaseIfDirty,
  restoreFromCloudBackupIfNewer,
  flushCloudBackupSyncOrNow,
  hashPassword,
  buildLeaderboards,
  buildAllTimeframeLeaderboards,
  getLeaderboardResetBoundaries,
  logDatabaseEvent,
  recordUserLogin,
  recordVerifiedRun,
  updatePlayerRecordsAdmin,
  updateLeaderboardRunAdmin,
  addLeaderboardRunAdmin,
  toggleUserRunsVisibilityAdmin,
  getAllRunsAdmin,
  deleteLeaderboardEntryAdmin,
  adminUpdateUserSkins,
  adminUpdatePlayerDuelElo,
  adminUpdatePlayerDuel2v2Elo,
  adminUpdatePlayerDuelPoints,
  resetAllRecordsAdmin,
  BACKUPS_DIR,
  TEMPLATE_FILE,
  formatReadableTimestamp,
  formatDanishTime,
  isWithinDanishWindow,
  DB_RETENTION_LIMITS,
  pruneModeRunsList,
  pruneBackups,
  isSkinUnlockedForUser,
  isSkinNaturallyUnlockedForUser,
  PIRATE_TOKEN_ODDS_BY_DIFFICULTY,
  PIRATE_TOKEN_ODDS_DENOM,
  getBasePirateTokenOddsDenom,
  getPirateTokenOddsDenom,
  getTreasureHourState,
  setTreasureHourAdmin,
  clearTreasureHourAdmin,
  PIRATE_TOKEN_DURATION_MS,
  hasActivePirateToken,
  reconcileExpiredPirateTokenSkins,
  grantPirateShopToken,
  rollPirateShopTokenForPipes,
  settleCompletedLeaderboardPeriods,
  getUserActiveAllTimeLbSkins,
  getUserAllTimePlacements,
  reconcileUsersLostAllTimeSkins,
  mergeUserProgressionData,
  openBackgroundCaseForUser,
  saveUserCustomBackgroundMedia,
  checkBanForSignals,
  banPlayerAndAltsAdmin,
  unbanPlayerAdmin,
  getChatMessages,
  addChatMessage,
  createGlobalAnnouncementAdmin,
  getRecentGlobalAnnouncements,
  createCoinGiveawayAdmin,
  enterCoinGiveaway,
  settleExpiredGiveaways,
  getActiveGiveawaysForClient,
  addFeedbackSubmission,
  getFeedbackSubmissions,
  deleteFeedbackSubmissionAdmin,
  calculateDuelEloUpdate,
  splitDuel2v2TeamElo,
  recordDuelMatchResult,
  recordDuel2v2MatchResult,
  getPlayerRankedDuelHistory,
  buildDuelRankedLeaderboard,
  buildDuel2v2RankedLeaderboard,
  buildDuelHighScoreLeaderboard,
  trackUserClientSignals,
  enrichOverviewWithClientSignals,
  findAltAccountsForUser,
  deletePlayerAccountAdmin,
  scoreUserAccountPriority,
  checkAccountRegistrationAllowance,
  adminSetUserAccountLimit,
  areUsersAltLinked,
  ALL_MODES,
  EXTREME_UNLOCK_REQS,
  hasNaturallyUnlockedExtremeMode,
  hasUnlockedExtremeMode,
  adminSetExtremeAccess,
  mergeDatabaseSnapshotAdmin
};
