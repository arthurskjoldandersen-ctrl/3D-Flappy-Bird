/**
 * ============================================================================
 * UI VIEWS, LOCKER GRIDS, STATS, LEADERBOARD, AUTH & THEMES (ui-views.js)
 * ============================================================================
 */
'use strict';

class FlappyBirdUIAndProgression {
        loadLocalRecords() {
          try {
            const raw = localStorage.getItem('flappy3d_records_v2');
            if (raw) {
              const parsed = JSON.parse(raw);
              const r = {
                easy: Number(parsed.easy) || 0,
                medium: Number(parsed.medium) || 0,
                hard: Number(parsed.hard) || 0,
                extreme: Number(parsed.extreme) || 0
              };
              // Sanitize: purge corrupted 109/40/27 baseline so guests & players start with their true records
              if (r.easy === 109 && r.medium === 40 && r.hard === 27) {
                const clean = { easy: 0, medium: 0, hard: 0, extreme: 0 };
                try { localStorage.setItem('flappy3d_records_v2', JSON.stringify(clean)); } catch (_) {}
                return clean;
              }
              return r;
            }
          } catch (_) {}
          const baseline = { easy: 0, medium: 0, hard: 0, extreme: 0 };
          try {
            localStorage.setItem('flappy3d_records_v2', JSON.stringify(baseline));
          } catch (_) {}
          return baseline;
        }

        saveLocalRecords() {
          try {
            localStorage.setItem('flappy3d_records_v2', JSON.stringify(this.localRecords));
          } catch (_) {}
        }

        getEmptyCareerStats() {
          const defaultModeStat = () => ({ runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 });
          return {
            totalRuns: 0,
            totalScore: 0,
            totalFlaps: 0,
            lastScore: 0,
            lastMode: 'medium',
            modes: {
              easy: defaultModeStat(),
              medium: defaultModeStat(),
              hard: defaultModeStat(),
              extreme: defaultModeStat()
            }
          };
        }

        getEmptyTrollQuests() {
          return {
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
        }

        loadCareerStats() {
          try {
            const raw = localStorage.getItem('flappy3d_career_v1');
            if (raw) {
              const parsed = JSON.parse(raw);
              const pm = (parsed.modes && typeof parsed.modes === 'object') ? parsed.modes : {};
              const normMode = (m) => ({
                runs: Number(m && m.runs) || 0,
                totalScore: Number(m && m.totalScore) || 0,
                totalFlaps: Number(m && m.totalFlaps) || 0,
                lastScore: Number(m && m.lastScore) || 0
              });
              return {
                totalRuns: Number(parsed.totalRuns) || 0,
                totalScore: Number(parsed.totalScore) || 0,
                totalFlaps: Number(parsed.totalFlaps) || 0,
                lastScore: Number(parsed.lastScore) || 0,
                lastMode: parsed.lastMode || 'medium',
                modes: {
                  easy: normMode(pm.easy),
                  medium: normMode(pm.medium),
                  hard: normMode(pm.hard),
                  extreme: normMode(pm.extreme)
                }
              };
            }
          } catch (_) {}
          return this.getEmptyCareerStats();
        }

        saveCareerStats() {
          try {
            localStorage.setItem('flappy3d_career_v1', JSON.stringify(this.careerStats));
          } catch (_) {}
        }

        loadTrollQuests() {
          try {
            const raw = localStorage.getItem('flappy3d_troll_quests_v1');
            if (raw) {
              const p = JSON.parse(raw);
              return {
                unlockedIds: (p.unlockedIds && typeof p.unlockedIds === 'object') ? p.unlockedIds : {},
                scoreDeaths: (p.scoreDeaths && typeof p.scoreDeaths === 'object') ? p.scoreDeaths : {},
                recentScores: Array.isArray(p.recentScores) ? p.recentScores.slice(-10) : [],
                recentModes: Array.isArray(p.recentModes) ? p.recentModes.slice(-10) : [],
                zeroFlapDeaths: Number(p.zeroFlapDeaths) || 0,
                chokeMilestones: Number(p.chokeMilestones) || 0,
                bestFlapsUnder5: Number(p.bestFlapsUnder5) || 0,
                bestFlapsUnder8: Number(p.bestFlapsUnder8) || 0,
                bestFlapsSingleRun: Number(p.bestFlapsSingleRun) || 0,
                totalBonks: Number(p.totalBonks) || 0
              };
            }
          } catch (_) {}
          return this.getEmptyTrollQuests();
        }

        saveTrollQuests() {
          try {
            localStorage.setItem('flappy3d_troll_quests_v1', JSON.stringify(this.trollQuests));
          } catch (_) {}
        }

        getProgressionSyncPayload() {
          return {
            trollQuests: this.trollQuests || this.loadTrollQuests(),
            careerStats: this.careerStats || this.loadCareerStats()
          };
        }

        mergeProgressionFromServer(user) {
          if (!user) return;
          const uKey = typeof user.username === 'string' ? user.username.trim().toLowerCase() : '';
          let prevOwner = '';
          try { prevOwner = (localStorage.getItem('flappy3d_quest_owner') || '').trim().toLowerCase(); } catch (_) {}

          const switchingUsers = Boolean(prevOwner && uKey && prevOwner !== uKey);
          if (switchingUsers) {
            this.trollQuests = this.getEmptyTrollQuests();
            this.careerStats = this.getEmptyCareerStats();
          } else {
            if (!this.trollQuests) this.trollQuests = this.loadTrollQuests();
            if (!this.careerStats) this.careerStats = this.loadCareerStats();
          }
          if (uKey) {
            try { localStorage.setItem('flappy3d_quest_owner', uKey); } catch (_) {}
          }

          const stq = user.trollQuests && typeof user.trollQuests === 'object' ? user.trollQuests : null;
          const scs = user.careerStats && typeof user.careerStats === 'object' ? user.careerStats : null;
          const ltq = this.trollQuests;
          const lcs = this.careerStats;
          let clientAhead = false;

          if (!switchingUsers) {
            if (!stq && ((Number(ltq.totalBonks) || 0) > 0 || Object.keys(ltq.unlockedIds || {}).length > 0)) {
              clientAhead = true;
            }
            if (!scs && (Number(lcs.totalRuns) || 0) > 0) {
              clientAhead = true;
            }
          }

          if (stq) {
            const sUnlocked = stq.unlockedIds && typeof stq.unlockedIds === 'object' ? stq.unlockedIds : {};
            for (const k of Object.keys(ltq.unlockedIds || {})) {
              if (ltq.unlockedIds[k] && !sUnlocked[k]) clientAhead = true;
            }
            for (const k of Object.keys(sUnlocked)) {
              if (sUnlocked[k]) ltq.unlockedIds[k] = true;
            }
            const sDeaths = stq.scoreDeaths && typeof stq.scoreDeaths === 'object' ? stq.scoreDeaths : {};
            for (const k of Object.keys(ltq.scoreDeaths || {})) {
              if ((Number(ltq.scoreDeaths[k]) || 0) > (Number(sDeaths[k]) || 0)) clientAhead = true;
            }
            for (const k of Object.keys(sDeaths)) {
              const sv = Number(sDeaths[k]) || 0;
              if (sv > (Number(ltq.scoreDeaths[k]) || 0)) ltq.scoreDeaths[k] = sv;
            }
            ['zeroFlapDeaths', 'chokeMilestones', 'bestFlapsUnder5', 'bestFlapsUnder8', 'bestFlapsSingleRun', 'totalBonks'].forEach((f) => {
              const lv = Number(ltq[f]) || 0;
              const sv = Number(stq[f]) || 0;
              if (lv > sv) clientAhead = true;
              ltq[f] = Math.max(lv, sv);
            });
            if ((!Array.isArray(ltq.recentScores) || ltq.recentScores.length === 0) && Array.isArray(stq.recentScores)) {
              ltq.recentScores = stq.recentScores.slice(-10);
            }
            if ((!Array.isArray(ltq.recentModes) || ltq.recentModes.length === 0) && Array.isArray(stq.recentModes)) {
              ltq.recentModes = stq.recentModes.slice(-10);
            }
          }

          if (scs) {
            ['totalRuns', 'totalScore', 'totalFlaps'].forEach((f) => {
              const lv = Number(lcs[f]) || 0;
              const sv = Number(scs[f]) || 0;
              if (lv > sv) clientAhead = true;
              lcs[f] = Math.max(lv, sv);
            });
            if (!lcs.totalRuns && scs.lastScore) lcs.lastScore = Number(scs.lastScore) || 0;
            if (scs.modes && typeof scs.modes === 'object') {
              ['easy', 'medium', 'hard', 'extreme'].forEach((m) => {
                const sm = scs.modes[m];
                if (!sm || typeof sm !== 'object') return;
                if (!lcs.modes[m]) lcs.modes[m] = { runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 };
                ['runs', 'totalScore', 'totalFlaps'].forEach((f) => {
                  const lv = Number(lcs.modes[m][f]) || 0;
                  const sv = Number(sm[f]) || 0;
                  if (lv > sv) clientAhead = true;
                  lcs.modes[m][f] = Math.max(lv, sv);
                });
              });
            }
          }

          this.saveCareerStats();
          this.saveTrollQuests();
          if (clientAhead) {
            this.syncProgressionToServer();
          }
        }

        syncProgressionToServer(immediate = false) {
          if (!this.authToken || !this.currentUser) return;
          if (this._questsSyncTimer) clearTimeout(this._questsSyncTimer);
          const expectedUser = (this.currentUser.username || '').toLowerCase();
          const delayMs = immediate ? 600 : 25000;
          this._questsSyncTimer = setTimeout(() => {
            this._questsSyncTimer = null;
            if (!this.authToken || !this.currentUser) return;
            if ((this.currentUser.username || '').toLowerCase() !== expectedUser) return;
            this.apiRequest('/api/user/quests-sync', 'POST', this.getProgressionSyncPayload())
              .then((res) => {
                if (!this.currentUser || (this.currentUser.username || '').toLowerCase() !== expectedUser) return;
                if (res && res.trollQuests) this.currentUser.trollQuests = res.trollQuests;
                if (res && res.careerStats) this.currentUser.careerStats = res.careerStats;
              })
              .catch(() => {});
          }, delayMs);
        }

        reconcileTrollQuests() {
          const tq = this.trollQuests || this.loadTrollQuests();
          if (!tq.unlockedIds) tq.unlockedIds = {};
          const allPokeItems = (typeof BIRD_SKINS !== 'undefined' && typeof PIPE_SKINS !== 'undefined')
            ? [...BIRD_SKINS, ...PIPE_SKINS].filter(i => i.reqMode === 'pokemon' && i.pokeQuestId)
            : [];
          allPokeItems.forEach(item => {
            const prog = this.getPokemonQuestProgress(item.pokeQuestId);
            if (!prog.unlocked) {
              delete tq.unlockedIds[item.pokeQuestId];
            } else {
              tq.unlockedIds[item.pokeQuestId] = true;
            }
          });
          this.saveTrollQuests();
        }

        validateAndReconcileEquippedSkins() {
          if (typeof BIRD_SKINS === 'undefined' || typeof PIPE_SKINS === 'undefined') return;
          let skinChanged = false;
          let pipeChanged = false;
          let bgChanged = false;

          const birdObj = BIRD_SKINS.find(s => s.id === this.selectedSkinId);
          let lostAllTimeSkinName = '';
          if (!birdObj || !this.isCosmeticUnlocked(birdObj)) {
            if (birdObj && birdObj.reqMode === 'leaderboard' && birdObj.lbTimeframe === 'all') {
              lostAllTimeSkinName = birdObj.name || '';
            }
            this.selectedSkinId = 'classic';
            skinChanged = true;
            try { localStorage.setItem('flappy3d_skin', 'classic'); } catch (_) {}
          }

          const pipeObj = PIPE_SKINS.find(p => p.id === this.selectedPipeSkinId);
          if (!pipeObj || !this.isCosmeticUnlocked(pipeObj)) {
            this.selectedPipeSkinId = 'classic_pipe';
            pipeChanged = true;
            try { localStorage.setItem('flappy3d_pipe_skin', 'classic_pipe'); } catch (_) {}
          }

          if (typeof BACKGROUND_SKINS !== 'undefined' && Array.isArray(BACKGROUND_SKINS)) {
            const bgId = this.selectedBackgroundId || 'bg_classic';
            const bgObj = BACKGROUND_SKINS.find(b => b.id === bgId);
            if (!bgObj || !this.isCosmeticUnlocked(bgObj)) {
              this.selectedBackgroundId = 'bg_classic';
              bgChanged = true;
              try { localStorage.setItem('flappy3d_background_skin', 'bg_classic'); } catch (_) {}
            }
          }

          if (skinChanged) {
            this.applySkin('classic', Boolean(this.authToken && this.currentUser));
            if (lostAllTimeSkinName && typeof this.showLockerToast === 'function') {
              this.showLockerToast(`📉 Lost All-Time Leaderboard spot for "${lostAllTimeSkinName}" — equipped Sunny Canary.`, false);
            }
          }
          if (pipeChanged) {
            this.applyPipeSkin('classic_pipe', Boolean(this.authToken && this.currentUser));
          }
          if (bgChanged && typeof this.applyBackgroundSkin === 'function') {
            this.applyBackgroundSkin('bg_classic', Boolean(this.authToken && this.currentUser));
          }
        }

        getSequenceMatchProgress(historyArr, targetSeq) {
          for (let len = targetSeq.length; len >= 1; len--) {
            if (historyArr.length < len) continue;
            let match = true;
            for (let i = 0; i < len; i++) {
              if (historyArr[historyArr.length - len + i] !== targetSeq[i]) {
                match = false;
                break;
              }
            }
            if (match) return len;
          }
          return 0;
        }

        getTrollQuestProgress(questId, target = 1) {
          const tq = this.trollQuests || this.loadTrollQuests();
          if (tq.unlockedIds && tq.unlockedIds[questId]) {
            return { current: target, target, percent: 100, unlocked: true };
          }

          let current = 0;
          const sd = tq.scoreDeaths || {};
          const rs = tq.recentScores || [];
          const rm = tq.recentModes || [];

          switch (questId) {
            case 'die_67_x5':
            case 'die_67_pipe_x3':
              current = Number(sd[67]) || 0;
              break;
            case 'seq_10_9_21': {
              const p1 = this.getSequenceMatchProgress(rs, [10, 9, 21]);
              const p2 = this.getSequenceMatchProgress(rs, [9, 10, 21]);
              current = Math.max(p1, p2);
              break;
            }
            case 'die_0_x10':
              current = Number(sd[0]) || 0;
              break;
            case 'seq_7_7_7':
              current = this.getSequenceMatchProgress(rs, [7, 7, 7]);
              break;
            case 'die_69_x3':
              current = Number(sd[69]) || 0;
              break;
            case 'zero_flap_x5':
              current = Number(tq.zeroFlapDeaths) || 0;
              break;
            case 'flap_50_under_5':
              current = Math.min(target, Number(tq.bestFlapsUnder5) || 0);
              break;
            case 'seq_1_2_3_5':
              current = this.getSequenceMatchProgress(rs, [1, 2, 3, 5]);
              break;
            case 'choke_milestone_x3':
              current = Number(tq.chokeMilestones) || 0;
              break;
            case 'seq_easy_med_hard':
              current = this.getSequenceMatchProgress(rm, ['easy', 'medium', 'hard']);
              break;
            case 'die_21_x3':
              current = Number(sd[21]) || 0;
              break;
            case 'seq_0_x5':
              current = this.getSequenceMatchProgress(rs, [0, 0, 0, 0, 0]);
              break;
            case 'seq_4_0_4':
              current = this.getSequenceMatchProgress(rs, [4, 0, 4]);
              break;
            case 'seq_1_1_1':
              current = this.getSequenceMatchProgress(rs, [1, 1, 1]);
              break;
            case 'total_bonks_25':
              current = Math.min(target, Math.max(Number(tq.totalBonks) || 0, (this.careerStats && this.careerStats.totalRuns) || 0));
              break;
            case 'seq_12_12':
              current = this.getSequenceMatchProgress(rs, [12, 12]);
              break;
            case 'die_2_x5':
              current = Number(sd[2]) || 0;
              break;
            case 'stonks_25_to_0':
              if (rs.length >= 2 && rs[rs.length - 2] >= 25 && rs[rs.length - 1] === 0) {
                current = 1;
              } else {
                current = 0;
              }
              break;
            case 'single_run_80_flaps':
              current = Math.min(target, Number(tq.bestFlapsSingleRun) || 0);
              break;
            default:
              current = 0;
          }

          const clamped = Math.min(target, Math.max(0, current));
          const percent = Math.max(0, Math.min(100, Math.round((clamped / target) * 100)));
          return { current: clamped, target, percent, unlocked: clamped >= target };
        }

        getPokemonQuestProgress(questId) {
          const tq = this.trollQuests || this.loadTrollQuests();
          const sd = tq.scoreDeaths || {};
          const eBest = this.getBestForDifficulty('easy');
          const mBest = this.getBestForDifficulty('medium');
          const hBest = this.getBestForDifficulty('hard');
          const careerPipes = (this.careerStats && this.careerStats.totalScore) || 0;

          const multiModeEval = (medReq, easyReq, hardReq) => {
            const pMed = mBest / medReq;
            const pEasy = eBest / easyReq;
            const pHard = hBest / hardReq;
            if (pMed >= 1 || pEasy >= 1 || pHard >= 1) {
              return { current: medReq, target: medReq, percent: 100, unlocked: true };
            }
            if (pEasy > pMed && pEasy >= pHard) {
              return { current: eBest, target: easyReq, percent: Math.min(100, Math.round(pEasy * 100)), unlocked: false };
            }
            if (pHard > pMed && pHard > pEasy) {
              return { current: hBest, target: hardReq, percent: Math.min(100, Math.round(pHard * 100)), unlocked: false };
            }
            return { current: mBest, target: medReq, percent: Math.min(100, Math.round(pMed * 100)), unlocked: false };
          };

          switch (questId) {
            case 'poke_pikachu':
              return multiModeEval(50, 95, 32);
            case 'poke_charmander':
            case 'poke_eevee':
              return multiModeEval(48, 90, 30);
            case 'poke_squirtle':
              return multiModeEval(45, 85, 28);
            case 'poke_bulbasaur':
              return multiModeEval(42, 80, 26);
            case 'poke_pipe_pokeball':
              return multiModeEval(40, 75, 25);
            case 'poke_mew':
              return multiModeEval(65, 125, 42);
            case 'poke_masterball':
              return multiModeEval(70, 135, 46);
            case 'poke_charizard':
              return multiModeEval(60, 115, 38);
            case 'poke_gengar':
              return multiModeEval(55, 105, 35);
            case 'poke_lucario':
              return multiModeEval(58, 110, 36);
            case 'poke_greninja':
              return multiModeEval(56, 108, 35);
            case 'poke_mewtwo':
              return multiModeEval(72, 140, 48);
            case 'poke_rayquaza':
              return multiModeEval(80, 155, 55);
            case 'poke_snorlax': {
              const fallback = multiModeEval(52, 100, 34);
              if (careerPipes >= 500 || fallback.unlocked) {
                return { current: 500, target: 500, percent: 100, unlocked: true };
              }
              const cPct = Math.round((careerPipes / 500) * 100);
              if (cPct >= fallback.percent) {
                return { current: careerPipes, target: 500, percent: cPct, unlocked: false };
              }
              return fallback;
            }
            case 'poke_bidoof': {
              const d15 = Number(sd[15]) || 0;
              const fallback = multiModeEval(45, 85, 28);
              if (d15 >= 4 || fallback.unlocked) {
                return { current: 4, target: 4, percent: 100, unlocked: true };
              }
              const dPct = Math.round((d15 / 4) * 100);
              if (dPct >= fallback.percent) {
                return { current: d15, target: 4, percent: dPct, unlocked: false };
              }
              return fallback;
            }
            case 'poke_jigglypuff': {
              const d39 = Number(sd[39]) || 0;
              const fallback = multiModeEval(44, 85, 28);
              if (d39 >= 2 || fallback.unlocked) {
                return { current: 2, target: 2, percent: 100, unlocked: true };
              }
              const dPct = Math.round((d39 / 2) * 100);
              if (dPct >= fallback.percent) {
                return { current: d39, target: 2, percent: dPct, unlocked: false };
              }
              return fallback;
            }
            case 'poke_magikarp': {
              const splashFlaps = Math.min(50, Number(tq.bestFlapsUnder8) || 0);
              const fallback = multiModeEval(46, 88, 29);
              if (splashFlaps >= 50 || fallback.unlocked) {
                return { current: 50, target: 50, percent: 100, unlocked: true };
              }
              const fPct = Math.round((splashFlaps / 50) * 100);
              if (fPct >= fallback.percent) {
                return { current: splashFlaps, target: 50, percent: fPct, unlocked: false };
              }
              return fallback;
            }
            case 'poke_meowth': {
              const fallback = multiModeEval(50, 95, 32);
              if (careerPipes >= 350 || fallback.unlocked) {
                return { current: 350, target: 350, percent: 100, unlocked: true };
              }
              const cPct = Math.round((careerPipes / 350) * 100);
              if (cPct >= fallback.percent) {
                return { current: careerPipes, target: 350, percent: cPct, unlocked: false };
              }
              return fallback;
            }
            default:
              return multiModeEval(50, 95, 32);
          }
        }

        recordTrollQuestRun(achievedScore, diffKey, extraFlapCount, options = {}) {
          const tq = this.trollQuests;
          const s = Number(achievedScore) || 0;
          const totalFlapsInRun = (Number(extraFlapCount) || 0) + 1;

          tq.totalBonks = (Number(tq.totalBonks) || 0) + 1;
          tq.scoreDeaths[s] = (Number(tq.scoreDeaths[s]) || 0) + 1;

          tq.recentScores.push(s);
          if (tq.recentScores.length > 10) tq.recentScores.shift();

          tq.recentModes.push(diffKey);
          if (tq.recentModes.length > 10) tq.recentModes.shift();

          if (extraFlapCount === 0) {
            tq.zeroFlapDeaths = (Number(tq.zeroFlapDeaths) || 0) + 1;
          }

          if (s === 9 || s === 24 || s === 49 || s === 99) {
            tq.chokeMilestones = (Number(tq.chokeMilestones) || 0) + 1;
          }

          if (s < 5 && totalFlapsInRun > (tq.bestFlapsUnder5 || 0)) {
            tq.bestFlapsUnder5 = totalFlapsInRun;
          }

          if (s < 8 && totalFlapsInRun > (tq.bestFlapsUnder8 || 0)) {
            tq.bestFlapsUnder8 = totalFlapsInRun;
          }

          if (totalFlapsInRun > (tq.bestFlapsSingleRun || 0)) {
            tq.bestFlapsSingleRun = totalFlapsInRun;
          }

          // Permanently lock in any completed Meme or Pokémon Quests so sequence/special quests stay unlocked forever!
          let unlockedNewQuest = false;
          const allMemeItems = [...BIRD_SKINS, ...PIPE_SKINS].filter(i => i.reqMode === 'meme' && i.trollQuestId);
          allMemeItems.forEach(item => {
            const prog = this.getTrollQuestProgress(item.trollQuestId, item.reqScore);
            if (prog.unlocked) {
              if (!tq.unlockedIds[item.trollQuestId]) unlockedNewQuest = true;
              tq.unlockedIds[item.trollQuestId] = true;
            }
          });

          const allPokeItems = [...BIRD_SKINS, ...PIPE_SKINS].filter(i => i.reqMode === 'pokemon' && i.pokeQuestId);
          allPokeItems.forEach(item => {
            const prog = this.getPokemonQuestProgress(item.pokeQuestId);
            if (prog.unlocked) {
              if (!tq.unlockedIds[item.pokeQuestId]) unlockedNewQuest = true;
              tq.unlockedIds[item.pokeQuestId] = true;
            } else {
              delete tq.unlockedIds[item.pokeQuestId];
            }
          });

          this.saveTrollQuests();
          if (!options || !options.skipImmediateSync) {
            this.syncProgressionToServer(unlockedNewQuest);
          }
        }

        getBestForDifficulty(diffKey) {
          if (this.currentUser && this.currentUser.records) {
            return Number(this.currentUser.records[diffKey]) || 0;
          }
          return Number(this.localRecords && this.localRecords[diffKey]) || 0;
        }

        getHighestScoreAnyMode() {
          return Math.max(
            this.getBestForDifficulty('easy'),
            this.getBestForDifficulty('medium'),
            this.getBestForDifficulty('hard')
          );
        }

        hasActivePirateToken() {
          if (!this.currentUser) return false;
          return (Number(this.currentUser.pirateTokenExpiresAt) || 0) > Date.now();
        }

        formatPiratePassRemaining(expiresAt) {
          const remMs = Math.max(0, (Number(expiresAt) || 0) - Date.now());
          if (remMs <= 0) return 'Expired';
          const totalMin = Math.ceil(remMs / 60000);
          const days = Math.floor(totalMin / (60 * 24));
          const hours = Math.floor((totalMin % (60 * 24)) / 60);
          const mins = totalMin % 60;
          if (days > 0) return `${days}d ${hours}h ${mins}m remaining`;
          if (hours > 0) return `${hours}h ${mins}m remaining`;
          return `${mins}m remaining`;
        }

        updatePiratePassBanners() {
          const isActive = this.hasActivePirateToken();
          const expAt = Number(this.currentUser && this.currentUser.pirateTokenExpiresAt) || 0;
          const remStr = isActive ? this.formatPiratePassRemaining(expAt) : '';

          const lobbyBanner = document.getElementById('pirate-pass-lobby-banner');
          const lobbyTimer = document.getElementById('pirate-pass-lobby-timer');
          const lockerBanner = document.getElementById('pirate-pass-locker-banner');
          const lockerTimer = document.getElementById('pirate-pass-locker-timer');

          if (lobbyBanner) lobbyBanner.style.display = isActive ? 'flex' : 'none';
          if (lobbyTimer && isActive) lobbyTimer.textContent = remStr;
          if (lockerBanner) lockerBanner.style.display = isActive ? 'flex' : 'none';
          if (lockerTimer && isActive) lockerTimer.textContent = remStr;

          const lockerBtn = document.getElementById('btn-pirate-banner-locker');
          if (lockerBtn && !lockerBtn._pirateBound) {
            lockerBtn._pirateBound = true;
            lockerBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              this.switchView('skins');
            });
          }
          const replayBtn = document.getElementById('btn-pirate-banner-replay');
          if (replayBtn && !replayBtn._pirateBound) {
            replayBtn._pirateBound = true;
            replayBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              this.showPirateShopTokenAnimation({
                isReplay: true,
                expiresAt: Number(this.currentUser && this.currentUser.pirateTokenExpiresAt) || 0,
                difficulty: (this.currentUser && this.currentUser.pirateTokenLastDifficulty) || '',
                oddsDenom: Number(this.currentUser && this.currentUser.pirateTokenLastOddsDenom) || 0
              });
            });
          }

          // If Pirate Pass just expired while the player had the page open, reconcile unowned equipped skins
          if (this._wasPirateTokenActive && !isActive) {
            this._wasPirateTokenActive = false;
            if (typeof this.validateAndReconcileEquippedSkins === 'function') {
              this.validateAndReconcileEquippedSkins();
            }
            if (typeof this.renderAllCosmeticGrids === 'function') {
              this.renderAllCosmeticGrids();
            }
          } else {
            this._wasPirateTokenActive = isActive;
          }
        }

        closePirateShopTokenAnimation() {
          const overlay = document.getElementById('pirate-token-overlay');
          if (overlay) {
            overlay.style.display = 'none';
            overlay.classList.remove('active');
          }
          const burst = document.getElementById('pirate-coin-burst');
          if (burst) burst.innerHTML = '';
        }

        showPirateShopTokenAnimation(options = {}) {
          const overlay = document.getElementById('pirate-token-overlay');
          if (!overlay) return;

          const isReplay = Boolean(options && options.isReplay);
          const pipeNumber = Number(options && options.pipeNumber) || 0;
          const expiresAt = Number(options && options.expiresAt) || Number(this.currentUser && this.currentUser.pirateTokenExpiresAt) || (Date.now() + 7 * 24 * 60 * 60 * 1000);
          const diffOddsMap = { easy: 35000, medium: 30000, hard: 25000, extreme: 20000 };
          const rawDiff = String((options && options.difficulty) || (this.currentUser && this.currentUser.pirateTokenLastDifficulty) || '').trim().toLowerCase();
          const diffKey = Object.prototype.hasOwnProperty.call(diffOddsMap, rawDiff) ? rawDiff : '';
          const oddsDenom = Number(options && options.oddsDenom)
            || Number(this.currentUser && this.currentUser.pirateTokenLastOddsDenom)
            || (diffKey ? diffOddsMap[diffKey] : 0);
          const oddsStr = oddsDenom > 0 ? oddsDenom.toLocaleString('en-US') : '';
          const diffLabel = diffKey ? (diffKey.charAt(0).toUpperCase() + diffKey.slice(1)) : '';

          const stampEl = document.getElementById('pirate-rarity-stamp');
          if (stampEl) {
            if (oddsStr && diffLabel) {
              stampEl.textContent = `☠️ ULTRA-RARE 1 IN ${oddsStr} ${diffLabel.toUpperCase()} PIPE DROP ☠️`;
            } else if (oddsStr) {
              stampEl.textContent = `☠️ ULTRA-RARE 1 IN ${oddsStr} PIPE DROP ☠️`;
            } else {
              stampEl.textContent = '☠️ ULTRA-RARE PIRATE PIPE DROP ☠️';
            }
          }

          const subtitleEl = document.getElementById('pirate-token-subtitle');
          if (subtitleEl) {
            const oddsPhrase = oddsStr ? `1-in-${oddsStr} ` : 'legendary ';
            const modePhrase = diffLabel ? ` in ${diffLabel}` : '';
            subtitleEl.textContent = pipeNumber > 0
              ? `Ahoy! You hit the ${oddsPhrase}Pirate Shop Token${modePhrase} on Pipe #${pipeNumber}!`
              : `Ahoy! You discovered the ${oddsPhrase}Pirate Shop Token${modePhrase}!`;
          }
          const expiryEl = document.getElementById('pirate-reveal-expiry-text');
          if (expiryEl) {
            expiryEl.textContent = `⏳ Active for ${this.formatPiratePassRemaining(expiresAt)} (7-Day Full Access)`;
          }

          // Re-trigger spinning 3D token entrance cleanly
          const coinWrap = document.getElementById('pirate-token-coin-wrap');
          if (coinWrap) {
            const coinEl = coinWrap.querySelector('.pirate-token-coin');
            if (coinEl) {
              coinEl.style.animation = 'none';
              void coinEl.offsetWidth;
              coinEl.style.animation = '';
            }
          }

          // Spawn exploding gold doubloons & sparkles
          const burstEl = document.getElementById('pirate-coin-burst');
          if (burstEl) {
            burstEl.innerHTML = '';
            const glyphs = ['🪙', '🏴‍☠️', '✨', '💎', '⭐', '🪙'];
            for (let i = 0; i < 28; i++) {
              const p = document.createElement('span');
              p.className = 'pirate-coin-particle';
              p.textContent = glyphs[i % glyphs.length];
              const angle = (Math.PI * 2 * i) / 28 + (Math.random() * 0.25 - 0.125);
              const dist = 160 + Math.random() * 240;
              const dx = Math.round(Math.cos(angle) * dist);
              const dy = Math.round(Math.sin(angle) * dist);
              const rot = Math.round((Math.random() > 0.5 ? 1 : -1) * (240 + Math.random() * 480));
              const dur = (1.35 + Math.random() * 0.95).toFixed(2);
              const delay = (Math.random() * 0.35).toFixed(2);
              p.style.setProperty('--dx', `${dx}px`);
              p.style.setProperty('--dy', `${dy}px`);
              p.style.setProperty('--rot', `${rot}deg`);
              p.style.setProperty('--dur', `${dur}s`);
              p.style.setProperty('--delay', `${delay}s`);
              burstEl.appendChild(p);
            }
          }

          overlay.style.display = 'flex';
          overlay.classList.add('active');

          if (this.sound && typeof this.sound.playPirateShopFanfare === 'function') {
            this.sound.playPirateShopFanfare();
          }

          const openLockerBtn = document.getElementById('btn-pirate-open-locker');
          if (openLockerBtn) {
            openLockerBtn.onclick = (e) => {
              e.stopPropagation();
              this.closePirateShopTokenAnimation();
              this.switchView('skins');
            };
          }
          const closeBtn = document.getElementById('btn-pirate-claim-close');
          if (closeBtn) {
            closeBtn.onclick = (e) => {
              e.stopPropagation();
              this.closePirateShopTokenAnimation();
            };
          }
          overlay.onclick = (e) => {
            if (e.target === overlay) this.closePirateShopTokenAnimation();
          };

          if (!isReplay) {
            this._pendingPirateTokenReveal = null;
            if (this.currentUser) {
              this.currentUser.pirateTokenPendingAnimation = false;
            }
            this.updatePiratePassBanners();
            if (typeof this.renderAllCosmeticGrids === 'function') {
              this.renderAllCosmeticGrids();
            }
            if (this.authToken) {
              this.apiRequest('/api/user/pirate-token-ack', 'POST', {}).catch(() => {});
            }
          }
        }

        checkAndTriggerPendingPirateAnimation() {
          // STRICT: Only play the Pirate Shop Token animation when safely back on the Lobby Menu so it NEVER ruins a run!
          if (typeof GAME_STATE !== 'undefined' && this.state !== GAME_STATE.START) return;
          if (this.currentAppView !== 'lobby') return;
          if (typeof document !== 'undefined' && document.body && document.body.classList.contains('in-game')) return;
          if (this.activeDuelLobbyId && this.activeDuelLobby && this.activeDuelLobby.status !== 'waiting' && this.activeDuelLobby.status !== 'finished') {
            return;
          }
          const overlay = document.getElementById('pirate-token-overlay');
          if (overlay && overlay.classList.contains('active')) return;

          const pendingLocal = this._pendingPirateTokenReveal;
          const pendingServer = Boolean(this.currentUser && this.currentUser.pirateTokenPendingAnimation && this.hasActivePirateToken());
          if (!pendingLocal && !pendingServer) return;

          if (this._pirateRevealTimer) clearTimeout(this._pirateRevealTimer);
          const revealOpts = pendingLocal
            ? { ...pendingLocal, isReplay: false }
            : {
              expiresAt: Number(this.currentUser.pirateTokenExpiresAt) || 0,
              pipeNumber: 0,
              difficulty: this.currentUser.pirateTokenLastDifficulty || '',
              oddsDenom: Number(this.currentUser.pirateTokenLastOddsDenom) || 0,
              isReplay: false
            };
          this._pirateRevealTimer = setTimeout(() => {
            this._pirateRevealTimer = null;
            if (typeof GAME_STATE !== 'undefined' && this.state !== GAME_STATE.START) return;
            if (this.currentAppView !== 'lobby') return;
            if (typeof document !== 'undefined' && document.body && document.body.classList.contains('in-game')) return;
            this.showPirateShopTokenAnimation(revealOpts);
          }, 260);
        }

        isCosmeticUnlockedWithoutPiratePass(item) {
          if (!item) return false;
          if (this.currentUser && Array.isArray(this.currentUser.adminLockedSkins) && this.currentUser.adminLockedSkins.includes(item.id)) {
            return false;
          }
          if (this.currentUser && Array.isArray(this.currentUser.grantedSkins) && this.currentUser.grantedSkins.includes(item.id)) {
            return true;
          }
          if (item.kind === 'bg' || item.reqMode === 'case') {
            if (item.id === 'bg_classic' || item.reqScore <= 0) return true;
            if (this.currentUser && Array.isArray(this.currentUser.unlockedBackgrounds) && this.currentUser.unlockedBackgrounds.includes(item.id)) {
              return true;
            }
            return false;
          }
          if (item.reqMode === 'leaderboard') {
            if (!this.currentUser) return false;
            if (item.lbTimeframe === 'all') {
              if (Array.isArray(this.currentUser.activeAllTimeLbSkins)) {
                return this.currentUser.activeAllTimeLbSkins.includes(item.id);
              }
              const liveRank = this.getCurrentPlayerUniqueLeaderboardRank(item.lbMode, 'all');
              if (liveRank <= 0 || liveRank > 3) return false;
              return liveRank === 1 || liveRank === item.lbRank;
            }
            return Array.isArray(this.currentUser.unlockedLeaderboardSkins) && this.currentUser.unlockedLeaderboardSkins.includes(item.id);
          }
          if (item.reqMode === 'meme' && item.trollQuestId) {
            return this.getTrollQuestProgress(item.trollQuestId, item.reqScore).unlocked;
          }
          if (item.reqMode === 'pokemon' && item.pokeQuestId) {
            return this.getPokemonQuestProgress(item.pokeQuestId).unlocked;
          }
          if (item.reqScore <= 0) return true;
          const anyBest = this.getHighestScoreAnyMode();
          if (item.altScore && anyBest >= item.altScore) return true;
          if (item.reqMode === 'any') {
            return anyBest >= item.reqScore;
          }
          return this.getBestForDifficulty(item.reqMode) >= item.reqScore;
        }

        isCosmeticUnlocked(item) {
          if (!item) return false;
          // Priority 1: Admin-locked skins stay locked and cannot be unlocked until MeDonut unlocks them
          if (this.currentUser && Array.isArray(this.currentUser.adminLockedSkins) && this.currentUser.adminLockedSkins.includes(item.id)) {
            return false;
          }
          // Priority 1.5: Active 7-day Pirate Shop Token unlocks EVERY bird, pipe, and background skin!
          if (this.hasActivePirateToken()) {
            return true;
          }
          // Priority 2: Admin-granted skins are unlocked immediately
          if (this.currentUser && Array.isArray(this.currentUser.grantedSkins) && this.currentUser.grantedSkins.includes(item.id)) {
            return true;
          }
          // Background Skins (unlocked via Cases shop or Admin grants; bg_classic is default)
          if (item.kind === 'bg' || item.reqMode === 'case') {
            if (item.id === 'bg_classic' || item.reqScore <= 0) return true;
            if (this.currentUser) {
              if (Array.isArray(this.currentUser.unlockedBackgrounds) && this.currentUser.unlockedBackgrounds.includes(item.id)) {
                return true;
              }
              if (this.currentUser.selectedBackground === item.id) {
                return true;
              }
            }
            return false;
          }
          // Leaderboard Champion Skins (All-Time: live placement, lost if overtaken; Daily/Weekly: permanently earned on finished day/week)
          if (item.reqMode === 'leaderboard') {
            if (!this.currentUser) return false;
            if (item.lbTimeframe === 'all') {
              if (Array.isArray(this.currentUser.activeAllTimeLbSkins)) {
                return this.currentUser.activeAllTimeLbSkins.includes(item.id);
              }
              const liveRank = this.getCurrentPlayerUniqueLeaderboardRank(item.lbMode, 'all');
              if (liveRank <= 0 || liveRank > 3) return false;
              return liveRank === 1 || liveRank === item.lbRank;
            }
            return Array.isArray(this.currentUser.unlockedLeaderboardSkins) && this.currentUser.unlockedLeaderboardSkins.includes(item.id);
          }
          // Priority 2.5: Skin equipped by database/admin is unlocked immediately (except live All-Time Leaderboard skins)
          if (this.currentUser && (this.currentUser.selectedSkin === item.id || this.currentUser.selectedPipeSkin === item.id)) {
            return true;
          }
          if (item.reqMode === 'meme' && item.trollQuestId) {
            return this.getTrollQuestProgress(item.trollQuestId, item.reqScore).unlocked;
          }
          if (item.reqMode === 'pokemon' && item.pokeQuestId) {
            return this.getPokemonQuestProgress(item.pokeQuestId).unlocked;
          }
          if (item.reqScore <= 0) return true;
          const anyBest = this.getHighestScoreAnyMode();
          if (item.altScore && anyBest >= item.altScore) return true;
          if (item.reqMode === 'any') {
            return anyBest >= item.reqScore;
          }
          return this.getBestForDifficulty(item.reqMode) >= item.reqScore;
        }

        getUnlockedBirdSkinCount() {
          return BIRD_SKINS.filter(s => this.isCosmeticUnlocked(s)).length;
        }

        getUnlockedPipeSkinCount() {
          return PIPE_SKINS.filter(s => this.isCosmeticUnlocked(s)).length;
        }

        getUnlockedBackgroundSkinCount() {
          if (typeof BACKGROUND_SKINS === 'undefined' || !Array.isArray(BACKGROUND_SKINS)) return 1;
          return BACKGROUND_SKINS.filter(b => this.isCosmeticUnlocked(b)).length;
        }

        getCosmeticCollectionCounts() {
          const birds = (typeof BIRD_SKINS !== 'undefined' && Array.isArray(BIRD_SKINS)) ? BIRD_SKINS.length : 0;
          const pipes = (typeof PIPE_SKINS !== 'undefined' && Array.isArray(PIPE_SKINS)) ? PIPE_SKINS.length : 0;
          const bgs = (typeof BACKGROUND_SKINS !== 'undefined' && Array.isArray(BACKGROUND_SKINS)) ? BACKGROUND_SKINS.length : 0;
          const unlockedBirds = this.getUnlockedBirdSkinCount();
          const unlockedPipes = this.getUnlockedPipeSkinCount();
          const unlockedBgs = bgs > 0 ? this.getUnlockedBackgroundSkinCount() : 0;
          const totalUnlocked = unlockedBirds + unlockedPipes + unlockedBgs;
          const totalCosmetics = birds + pipes + bgs;
          const totalPct = totalCosmetics > 0 ? Math.round((totalUnlocked / totalCosmetics) * 100) : 0;
          return {
            birds,
            pipes,
            bgs,
            unlockedBirds,
            unlockedPipes,
            unlockedBgs,
            totalUnlocked,
            totalCosmetics,
            totalPct
          };
        }

        getCurrentPlayerUniqueLeaderboardRank(modeKey, timeframeKey = 'all') {
          if (!this.currentUser || !this.currentUser.username) return 0;
          const targetName = this.currentUser.username.toLowerCase();
          const tfData = (this.timeframeLeaderboards && this.timeframeLeaderboards[timeframeKey]) ||
            (timeframeKey === 'all' ? this.leaderboards : null);
          const rawList = (tfData && Array.isArray(tfData[modeKey])) ? tfData[modeKey] : [];
          if (rawList.length === 0) return 0;

          const maxByPlayer = new Map();
          for (let i = 0; i < rawList.length; i++) {
            const entry = rawList[i];
            if (!entry || !entry.username || typeof entry.score !== 'number') continue;
            const uKey = String(entry.username).toLowerCase();
            const prev = maxByPlayer.get(uKey);
            if (!prev || entry.score > prev.score || (entry.score === prev.score && (entry.updatedAt || 0) < prev.updatedAt)) {
              maxByPlayer.set(uKey, { uKey, score: entry.score, updatedAt: entry.updatedAt || 0 });
            }
          }
          const ranked = Array.from(maxByPlayer.values()).sort((a, b) => (b.score - a.score) || (a.updatedAt - b.updatedAt));
          const idx = ranked.findIndex(r => r.uKey === targetName);
          return idx !== -1 ? (idx + 1) : 0;
        }

        getClientBanToken() {
          if (this._cachedBanToken) return this._cachedBanToken;
          try {
            const tok = localStorage.getItem('flappy3d_ban_token') || '';
            if (tok) {
              this._cachedBanToken = tok;
              return tok;
            }
          } catch (_) {}
          return '';
        }

        setClientBanToken(token) {
          const clean = typeof token === 'string' ? token.trim() : '';
          this._cachedBanToken = clean;
          try {
            if (clean) localStorage.setItem('flappy3d_ban_token', clean);
            else localStorage.removeItem('flappy3d_ban_token');
          } catch (_) {}
          try {
            if (typeof indexedDB !== 'undefined' && indexedDB && indexedDB.open) {
              const req = indexedDB.open('flappy3d_meta', 1);
              req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains('kv')) {
                  req.result.createObjectStore('kv');
                }
              };
              req.onsuccess = () => {
                try {
                  const tx = req.result.transaction('kv', 'readwrite');
                  const store = tx.objectStore('kv');
                  if (clean) store.put(clean, 'ban_token');
                  else store.delete('ban_token');
                } catch (_) {}
              };
            }
          } catch (_) {}
        }

        initBanTokenPersistence() {
          return new Promise((resolve) => {
            const existing = this.getClientBanToken();
            try {
              if (typeof indexedDB === 'undefined' || !indexedDB || !indexedDB.open) {
                return resolve(existing);
              }
              const req = indexedDB.open('flappy3d_meta', 1);
              req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains('kv')) {
                  req.result.createObjectStore('kv');
                }
              };
              req.onsuccess = () => {
                try {
                  const tx = req.result.transaction('kv', 'readonly');
                  const getReq = tx.objectStore('kv').get('ban_token');
                  getReq.onsuccess = () => {
                    const idbTok = (typeof getReq.result === 'string' && getReq.result) ? getReq.result : '';
                    if (idbTok && !existing) {
                      this._cachedBanToken = idbTok;
                      try { localStorage.setItem('flappy3d_ban_token', idbTok); } catch (_) {}
                    } else if (existing && !idbTok) {
                      this.setClientBanToken(existing);
                    }
                    resolve(this._cachedBanToken || idbTok || '');
                  };
                  getReq.onerror = () => resolve(existing);
                } catch (_) {
                  resolve(existing);
                }
              };
              req.onerror = () => resolve(existing);
            } catch (_) {
              resolve(existing);
            }
          });
        }

        showBannedScreen(banned, info = null) {
          this.isAccountBanned = Boolean(banned);
          if (banned && info && info.banToken) {
            this.setClientBanToken(info.banToken);
          } else if (!banned) {
            this.setClientBanToken('');
          }

          const modal = document.getElementById('banned-overlay-modal');
          if (modal) {
            modal.style.display = banned ? 'flex' : 'none';
            modal.classList.toggle('active', Boolean(banned));
          }
          if (banned) {
            this.state = GAME_STATE.START;
            document.body.classList.remove('in-game');
            const reasonEl = document.getElementById('banned-reason-text');
            if (reasonEl) reasonEl.textContent = (info && (info.banReason || info.reason)) || 'Banned by Administrator.';
            const accEl = document.getElementById('banned-account-text');
            if (accEl) accEl.textContent = (info && (info.rootUsername || (this.currentUser && this.currentUser.username))) || 'Suspended Account / Browser';
          }
        }

        // ------------------------------------------------------------------------
        // ONLINE API & AUTHENTICATION (WITH COLD-START 502/503 RESILIENT RETRIES)
        // ------------------------------------------------------------------------
        getClientDeviceId() {
          if (this._cachedDeviceId) return this._cachedDeviceId;
          let devId = '';
          try {
            devId = localStorage.getItem('flappy3d_device_id') || '';
          } catch (_) {}
          if (!devId && typeof document !== 'undefined' && document.cookie) {
            const m = document.cookie.match(/(?:^|;\s*)flappy3d_device_id=([^;]+)/);
            if (m && m[1]) devId = decodeURIComponent(m[1]);
          }
          if (!devId || devId.length < 8) {
            const randPart = (typeof crypto !== 'undefined' && crypto.randomUUID)
              ? crypto.randomUUID()
              : ('dev_' + Math.random().toString(36).slice(2) + Date.now().toString(36));
            devId = randPart.slice(0, 64);
          }
          try { localStorage.setItem('flappy3d_device_id', devId); } catch (_) {}
          try {
            if (typeof document !== 'undefined') {
              document.cookie = `flappy3d_device_id=${encodeURIComponent(devId)}; path=/; max-age=31536000; SameSite=Lax`;
            }
          } catch (_) {}
          this._cachedDeviceId = devId;
          return devId;
        }

        getClientHardwareFingerprint() {
          if (this._cachedHardwareFingerprint) return this._cachedHardwareFingerprint;
          let fp = 'fp_unknown';
          try {
            const nav = typeof navigator !== 'undefined' ? navigator : {};
            const scr = typeof screen !== 'undefined' ? screen : {};
            const tz = (typeof Intl !== 'undefined' && Intl.DateTimeFormat)
              ? (Intl.DateTimeFormat().resolvedOptions().timeZone || '')
              : '';
            let webglSig = '';
            let canvasSig = '';
            if (typeof document !== 'undefined') {
              try {
                const glCanvas = document.createElement('canvas');
                const gl = glCanvas.getContext('webgl') || glCanvas.getContext('experimental-webgl');
                if (gl) {
                  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
                  const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
                  const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
                  const extCount = (gl.getSupportedExtensions() || []).length;
                  webglSig = `${vendor || ''}/${renderer || ''}/${extCount}`;
                }
              } catch (_) {}
              try {
                const c2d = document.createElement('canvas');
                c2d.width = 180;
                c2d.height = 36;
                const ctx = c2d.getContext('2d');
                if (ctx) {
                  const grad = ctx.createLinearGradient(0, 0, 180, 0);
                  grad.addColorStop(0, '#ff6b35');
                  grad.addColorStop(1, '#2ec4b6');
                  ctx.fillStyle = grad;
                  ctx.fillRect(0, 0, 180, 36);
                  ctx.textBaseline = 'top';
                  ctx.font = '14px Arial, sans-serif';
                  ctx.fillStyle = '#062033';
                  ctx.fillText('Flappy3D-fp', 6, 4);
                  ctx.font = '13px monospace';
                  ctx.fillStyle = 'rgba(255,255,255,0.85)';
                  ctx.fillText('9876543210', 10, 18);
                  ctx.beginPath();
                  ctx.arc(155, 18, 10, 0, Math.PI * 1.5);
                  ctx.stroke();
                  const dataUrl = c2d.toDataURL();
                  let ch = 0x811c9dc5;
                  for (let j = 0; j < dataUrl.length; j++) {
                    ch ^= dataUrl.charCodeAt(j);
                    ch = Math.imul(ch, 0x01000193);
                  }
                  canvasSig = (ch >>> 0).toString(16).padStart(8, '0');
                }
              } catch (_) {}
            }
            const raw = [
              nav.userAgent || '',
              nav.platform || '',
              nav.language || '',
              String(nav.hardwareConcurrency || ''),
              String(nav.deviceMemory || ''),
              String(nav.maxTouchPoints ?? ''),
              `${scr.width || 0}x${scr.height || 0}x${scr.colorDepth || 0}`,
              `${scr.availWidth || 0}x${scr.availHeight || 0}`,
              String(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1),
              tz,
              webglSig,
              canvasSig
            ].join('|');
            // Deterministic 64-bit FNV-1a twin hash so incognito mode still matches same machine
            let h1 = 0x811c9dc5;
            let h2 = 0x811c9dc5;
            for (let i = 0; i < raw.length; i++) {
              const c = raw.charCodeAt(i);
              h1 ^= c;
              h1 = Math.imul(h1, 0x01000193);
              h2 ^= (c + i);
              h2 = Math.imul(h2, 0x01000193);
            }
            fp = 'fp_' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
          } catch (_) {}
          this._cachedHardwareFingerprint = fp;
          return fp;
        }

        getClientKnownAccounts() {
          const list = [];
          const pushName = (n) => {
            const clean = typeof n === 'string' ? n.trim() : '';
            if (clean && !list.some(x => x.toLowerCase() === clean.toLowerCase())) {
              list.push(clean.slice(0, 24));
            }
          };
          try {
            const raw = localStorage.getItem('flappy3d_known_accounts');
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) parsed.forEach(pushName);
            }
          } catch (_) {}
          try {
            if (typeof document !== 'undefined' && document.cookie) {
              const m = document.cookie.match(/(?:^|;\s*)flappy3d_known_accounts=([^;]+)/);
              if (m && m[1]) {
                decodeURIComponent(m[1]).split(',').forEach(pushName);
              }
            }
          } catch (_) {}
          if (this.currentUser && this.currentUser.username) {
            pushName(this.currentUser.username);
          }
          return list.slice(0, 15);
        }

        rememberClientAccount(username) {
          const clean = typeof username === 'string' ? username.trim().slice(0, 24) : '';
          if (!clean) return;
          const existing = this.getClientKnownAccounts().filter(x => x.toLowerCase() !== clean.toLowerCase());
          existing.unshift(clean);
          if (existing.length > 15) existing.length = 15;
          try { localStorage.setItem('flappy3d_known_accounts', JSON.stringify(existing)); } catch (_) {}
          try {
            if (typeof document !== 'undefined') {
              document.cookie = `flappy3d_known_accounts=${encodeURIComponent(existing.join(','))}; path=/; max-age=31536000; SameSite=Lax`;
            }
          } catch (_) {}
        }

        hasAcceptedCookies() {
          try {
            if (localStorage.getItem('flappy3d_cookie_consent') === '1') return true;
          } catch (_) {}
          try {
            if (typeof document !== 'undefined' && document.cookie) {
              if (/(?:^|;\s*)(?:flappy3d_cookie_consent|f3d_consent)=1(?:;|$)/.test(document.cookie)) {
                return true;
              }
            }
          } catch (_) {}
          return false;
        }

        showCookieConsentModal(show = true) {
          const modal = document.getElementById('cookie-consent-modal');
          if (!modal) return;
          modal.style.display = show ? 'flex' : 'none';
          modal.classList.toggle('active', Boolean(show));
        }

        async syncAcceptedCookiesWithServer(force = false) {
          try {
            if (!force) {
              let alreadySynced = false;
              try {
                alreadySynced = sessionStorage.getItem('flappy3d_cookie_synced') === '1';
              } catch (_) {}
              if (!alreadySynced && typeof document !== 'undefined' && /(?:^|;\s*)f3d_uid=/.test(document.cookie || '')) {
                alreadySynced = true;
              }
              if (alreadySynced) return;
            }
            const devId = this.getClientDeviceId();
            const known = this.getClientKnownAccounts();
            const headers = {
              'Content-Type': 'application/json',
              ...this.getClientSignalHeaders(),
              'X-Cookie-Consent': '1'
            };
            if (known.length > 0) headers['X-Known-Accounts'] = known.join(',');
            if (this.authToken) headers['Authorization'] = `Bearer ${this.authToken}`;
            const res = await fetch('/api/cookies/accept', {
              method: 'POST',
              headers,
              body: JSON.stringify({ deviceId: devId, knownAccounts: known })
            });
            if (res.ok) {
              try { sessionStorage.setItem('flappy3d_cookie_synced', '1'); } catch (_) {}
            }
            const data = await res.json().catch(() => null);
            if (data && data.banned) {
              this.showBannedScreen(true, data.banInfo || data);
            }
          } catch (_) {}
        }

        acceptGameCookies() {
          try { localStorage.setItem('flappy3d_cookie_consent', '1'); } catch (_) {}
          try {
            if (typeof document !== 'undefined') {
              document.cookie = 'flappy3d_cookie_consent=1; path=/; max-age=31536000; SameSite=Lax';
            }
          } catch (_) {}
          this.showCookieConsentModal(false);
          if (!this.currentUser && !this.isAccountBanned) {
            this.toggleGuestLoginModal(true);
          }
          this.syncAcceptedCookiesWithServer(true);
        }

        getClientSignalHeaders() {
          const headers = {
            'X-Device-Id': this.getClientDeviceId(),
            'X-Device-Fingerprint': this.getClientHardwareFingerprint()
          };
          const banTok = this.getClientBanToken();
          if (banTok) {
            headers['X-Ban-Token'] = banTok;
          }
          if (this.hasAcceptedCookies()) {
            headers['X-Cookie-Consent'] = '1';
          }
          const known = this.getClientKnownAccounts();
          if (known.length > 0) {
            headers['X-Known-Accounts'] = known.join(',');
          }
          return headers;
        }

        async apiRequest(path, method = 'GET', body = null, maxRetries = 2) {
          const headers = {
            'Content-Type': 'application/json',
            ...this.getClientSignalHeaders()
          };
          if (this.authToken) {
            headers['Authorization'] = `Bearer ${this.authToken}`;
          }

          let attempt = 0;
          while (attempt <= maxRetries) {
            try {
              const res = await fetch(path, {
                method,
                headers,
                body: body ? JSON.stringify(body) : null
              });

              if (res.ok) {
                return await res.json();
              }

              const status = res.status;
              // Handle server wake-up, transient load, or rate limit delays smoothly
              if ((status === 429 || status === 500 || status === 502 || status === 503 || status === 504) && attempt < maxRetries) {
                attempt++;
                await new Promise(r => setTimeout(r, Math.min(2400, attempt * 550)));
                continue;
              }

              const data = await res.json().catch(() => ({}));
              const reqErr = new Error(data.error || `Request failed (${status})`);
              reqErr.status = status;
              if (data && data.banned) {
                reqErr.banned = true;
                reqErr.banInfo = data;
                this.showBannedScreen(true, data);
              }
              throw reqErr;
            } catch (err) {
              const errMsg = String(err && err.message || '');
              const isProxyOrWakeup = errMsg.includes('502') || errMsg.includes('503') || errMsg.includes('504');
              const isNetworkErr = (err && err.name === 'TypeError') || errMsg.toLowerCase().includes('failed to fetch');

              if ((isProxyOrWakeup || isNetworkErr) && attempt < maxRetries) {
                attempt++;
                await new Promise(r => setTimeout(r, attempt * 800));
                continue;
              }

              const isLocalHost = typeof window !== 'undefined' && window.location && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
              if (isLocalHost && window.location.port !== '3000' && !(err && err.status) && !errMsg.includes('40')) {
                try {
                  const fallbackUrl = `http://localhost:3000${path.startsWith('/') ? '' : '/'}${path}`;
                  const fallbackRes = await fetch(fallbackUrl, {
                    method,
                    headers,
                    body: body ? JSON.stringify(body) : null
                  });
                  if (fallbackRes.ok) return await fallbackRes.json();
                } catch (_) {}
              }
              throw err;
            }
          }
        }

        showLockerToast(message, isError = false) {
          if (typeof document === 'undefined' || !document.body || !message) return;
          let toast = document.getElementById('locker-toast');
          if (!toast) {
            toast = document.createElement('div');
            toast.id = 'locker-toast';
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            toast.style.cssText = 'position:fixed;top:68px;left:50%;transform:translateX(-50%);z-index:99999;padding:10px 18px;border-radius:999px;font-weight:800;font-size:0.86rem;box-shadow:0 10px 28px rgba(15,23,42,0.35);pointer-events:none;transition:opacity 0.2s ease,transform 0.2s ease;opacity:0;max-width:min(92vw,460px);text-align:center;';
            document.body.appendChild(toast);
          }
          toast.textContent = String(message);
          if (isError) {
            toast.style.background = 'linear-gradient(135deg,#dc2626,#991b1b)';
            toast.style.color = '#ffffff';
            toast.style.border = '1.5px solid #fca5a5';
          } else {
            toast.style.background = 'linear-gradient(135deg,#0f172a,#1e293b)';
            toast.style.color = '#f8fafc';
            toast.style.border = '1.5px solid #38bdf8';
          }
          toast.style.opacity = '1';
          toast.style.transform = 'translateX(-50%) translateY(0)';
          clearTimeout(this._lockerToastTimer);
          this._lockerToastTimer = setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(-50%) translateY(-6px)';
          }, isError ? 3800 : 2200);
        }

        async initOnlineSession() {
          await this.initBanTokenPersistence();
          let bootInfo = null;
          try {
            // Combined bootstrap call: fetches server-info + session + leaderboards in 1 single request!
            const bootUrl = this.authToken
              ? '/api/server-info?withSession=1'
              : '/api/server-info?withLeaderboard=1';
            bootInfo = await this.apiRequest(bootUrl);
            const dot = document.getElementById('server-dot');
            if (dot) dot.classList.remove('offline');
            const lanEl = document.getElementById('lan-url-text');
            if (lanEl) {
              if (bootInfo.lanAddresses && bootInfo.lanAddresses.length > 0) {
                lanEl.textContent = `http://${bootInfo.lanAddresses[0]}:${bootInfo.port}`;
              } else {
                lanEl.textContent = window.location.origin;
              }
            }
            if (bootInfo && bootInfo.banned) {
              this.showBannedScreen(true, bootInfo.banInfo || bootInfo);
              this.clearLoggedInUser(false);
              return;
            }
            this.showBannedScreen(false);
          } catch (_) {
            const dot = document.getElementById('server-dot');
            if (dot) dot.classList.add('offline');
          }

          if (this.isAccountBanned) {
            this.clearLoggedInUser(false);
            return;
          }

          const acceptCookieBtn = document.getElementById('btn-accept-cookies');
          if (acceptCookieBtn && !acceptCookieBtn._boundCookieBtn) {
            acceptCookieBtn._boundCookieBtn = true;
            acceptCookieBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              this.acceptGameCookies();
            });
          }

          if (this.hasAcceptedCookies()) {
            this.syncAcceptedCookiesWithServer(false);
          } else {
            this.showCookieConsentModal(true);
          }

          const applyBootstrapLeaderboards = (payload) => {
            if (!payload || !payload.leaderboards) return false;
            this._lastLeaderboardFetchAt = Date.now();
            this.leaderboards = payload.leaderboards;
            if (payload.timeframeLeaderboards) {
              this.timeframeLeaderboards = payload.timeframeLeaderboards;
              try {
                localStorage.setItem('flappy3d_cached_timeframe_lb', JSON.stringify(payload.timeframeLeaderboards));
              } catch (_) {}
            }
            if (payload.resetBoundaries) {
              this.resetBoundaries = payload.resetBoundaries;
              if (typeof payload.resetBoundaries.serverTime === 'number') {
                this.clientServerTimeOffset = payload.resetBoundaries.serverTime - Date.now();
              }
            }
            try {
              localStorage.setItem('flappy3d_cached_leaderboards', JSON.stringify(payload.leaderboards));
            } catch (_) {}
            if (typeof this.updateResetTimerUI === 'function') {
              this.updateResetTimerUI();
            }
            this.renderLeaderboard();
            return true;
          };

          if (this.authToken) {
            // Fast path: server returned combined session + leaderboards inside /api/server-info?withSession=1
            if (bootInfo && typeof bootInfo.sessionValid === 'boolean') {
              if (bootInfo.sessionValid && bootInfo.user) {
                this.setLoggedInUser(bootInfo.user, this.authToken);
                if (!applyBootstrapLeaderboards(bootInfo)) {
                  await this.fetchLeaderboards();
                }
                return;
              }
              this.clearLoggedInUser(false);
              if (!this.currentUser && this.hasAcceptedCookies()) {
                this.toggleGuestLoginModal(true);
              }
              if (!applyBootstrapLeaderboards(bootInfo)) {
                await this.fetchLeaderboards();
              }
              return;
            }
            // Fallback path for older backends without ?withSession=1 support
            try {
              const data = await this.apiRequest('/api/me');
              this.setLoggedInUser(data.user, this.authToken);
              applyBootstrapLeaderboards(data);
              return;
            } catch (_) {
              this.clearLoggedInUser(false);
            }
          }

          // When on a Guest account and cookies are accepted, bring up the Login Prompt Screen asking the player to log in!
          if (!this.currentUser && this.hasAcceptedCookies()) {
            this.toggleGuestLoginModal(true);
          }

          if (!applyBootstrapLeaderboards(bootInfo)) {
            await this.fetchLeaderboards();
          }
        }

        getDefaultLeaderboardSnapshot() {
          return {
            easy: [
              { id: 'seed_e1', username: 'MeDonut', score: 109, verified: true, date: Date.now() - 3600000, skin: 'sakura' },
              { id: 'seed_e2', username: 'joslor11', score: 85, verified: true, date: Date.now() - 7200000, skin: 'emerald' },
              { id: 'seed_e3', username: 'SkyAce', score: 72, verified: true, date: Date.now() - 10800000, skin: 'crimson' },
              { id: 'seed_e4', username: 'ejstrup', score: 54, verified: true, date: Date.now() - 14400000, skin: 'cyber' },
              { id: 'seed_e5', username: 'thomsen', score: 41, verified: true, date: Date.now() - 18000000, skin: 'golden' }
            ],
            medium: [
              { id: 'seed_m1', username: 'joslor11', score: 42, verified: true, date: Date.now() - 3600000, skin: 'emerald' },
              { id: 'seed_m2', username: 'MeDonut', score: 40, verified: true, date: Date.now() - 7200000, skin: 'sakura' },
              { id: 'seed_m3', username: 'SkyAce', score: 38, verified: true, date: Date.now() - 10800000, skin: 'crimson' },
              { id: 'seed_m4', username: 'ejstrup', score: 29, verified: true, date: Date.now() - 14400000, skin: 'cyber' },
              { id: 'seed_m5', username: 'thomsen', score: 25, verified: true, date: Date.now() - 18000000, skin: 'golden' }
            ],
            hard: [
              { id: 'seed_h1', username: 'MeDonut', score: 27, verified: true, date: Date.now() - 3600000, skin: 'sakura' },
              { id: 'seed_h2', username: 'SkyAce', score: 24, verified: true, date: Date.now() - 7200000, skin: 'crimson' },
              { id: 'seed_h3', username: 'joslor11', score: 21, verified: true, date: Date.now() - 10800000, skin: 'emerald' },
              { id: 'seed_h4', username: 'ejstrup', score: 18, verified: true, date: Date.now() - 14400000, skin: 'cyber' },
              { id: 'seed_h5', username: 'thomsen', score: 15, verified: true, date: Date.now() - 18000000, skin: 'golden' }
            ],
            extreme: []
          };
        }

        scheduleSaveCachedLeaderboards() {
          const now = Date.now();
          if (this._lastLbStorageWriteAt && (now - this._lastLbStorageWriteAt < 25000)) {
            return;
          }
          if (this._lbStorageWriteTimer) clearTimeout(this._lbStorageWriteTimer);
          this._lbStorageWriteTimer = setTimeout(() => {
            this._lbStorageWriteTimer = null;
            this._lastLbStorageWriteAt = Date.now();
            try {
              if (this.timeframeLeaderboards) {
                localStorage.setItem('flappy3d_cached_timeframe_lb', JSON.stringify(this.timeframeLeaderboards));
              }
              if (this.leaderboards) {
                localStorage.setItem('flappy3d_cached_leaderboards', JSON.stringify(this.leaderboards));
              }
            } catch (_) {}
          }, 120);
        }

        async fetchLeaderboards(showAll = null) {
          if (showAll !== null) {
            this.lbShowAllPlayers = Boolean(showAll);
          }
          if (typeof this.updateLeaderboardToggleBtn === 'function') {
            this.updateLeaderboardToggleBtn();
          }
          if (this._fetchingLeaderboardPromise && showAll === null) {
            return this._fetchingLeaderboardPromise;
          }
          const fetchWork = (async () => {
            try {
              const url = this.lbShowAllPlayers ? '/api/leaderboard?all=true' : '/api/leaderboard';
              const data = await this.apiRequest(url);
              if (data && data.leaderboards) {
                this._lastLeaderboardFetchAt = Date.now();
                this.leaderboards = data.leaderboards;
                if (data.timeframeLeaderboards) {
                  this.timeframeLeaderboards = data.timeframeLeaderboards;
                }
                if (data.resetBoundaries) {
                  this.resetBoundaries = data.resetBoundaries;
                  if (typeof data.resetBoundaries.serverTime === 'number') {
                    this.clientServerTimeOffset = data.resetBoundaries.serverTime - Date.now();
                  }
                }
                this.scheduleSaveCachedLeaderboards();
                if (typeof this.updateResetTimerUI === 'function') {
                  this.updateResetTimerUI();
                }
                this.renderLeaderboard();
                return;
              }
            } catch (err) {
              // Live fetch failed, fall back to offline cache or snapshot
            }

            let cachedData = null;
            try {
              const raw = localStorage.getItem('flappy3d_cached_leaderboards');
              if (raw) cachedData = JSON.parse(raw);
              const rawTf = localStorage.getItem('flappy3d_cached_timeframe_lb');
              if (rawTf) {
                const parsedTf = JSON.parse(rawTf);
                if (parsedTf && parsedTf.all && parsedTf.weekly && parsedTf.daily) {
                  this.timeframeLeaderboards = parsedTf;
                }
              }
            } catch (_) {}

            if (!this.resetBoundaries && typeof this.computeLocalResetBoundaries === 'function') {
              this.resetBoundaries = this.computeLocalResetBoundaries();
            }
            if (typeof this.updateResetTimerUI === 'function') {
              this.updateResetTimerUI();
            }

            if (cachedData && typeof cachedData === 'object' && cachedData.easy) {
              this.leaderboards = cachedData;
              this.renderLeaderboard();
              return;
            }

            this.leaderboards = this.getDefaultLeaderboardSnapshot();
            if (!this.timeframeLeaderboards) {
              this.timeframeLeaderboards = {
                all: this.leaderboards,
                weekly: this.leaderboards,
                daily: this.leaderboards
              };
            }
            this.renderLeaderboard();
          })();

          this._fetchingLeaderboardPromise = fetchWork;
          try {
            return await fetchWork;
          } finally {
            if (this._fetchingLeaderboardPromise === fetchWork) {
              this._fetchingLeaderboardPromise = null;
            }
          }
        }

        updateLeaderboardToggleBtn() {
          const btn = document.getElementById('lb-toggle-top100-btn');
          const icon = document.getElementById('lb-toggle-icon');
          const text = document.getElementById('lb-toggle-text');
          if (!btn) return;
          if (this.lbShowAllPlayers) {
            btn.classList.add('active');
            if (icon) icon.textContent = '👥';
            if (text) text.textContent = 'All Players: ON';
            btn.title = 'Showing All Players! Click to view Top 100 Only.';
          } else {
            btn.classList.remove('active');
            if (icon) icon.textContent = '🌐';
            if (text) text.textContent = 'All Players: OFF';
            btn.title = 'Showing Top 100 Only. Click to view All Players.';
          }
        }

        computeLocalResetBoundaries(nowMs = Date.now() + (this.clientServerTimeOffset || 0)) {
          try {
            const dtf = new Intl.DateTimeFormat('en-US', {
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

            const getOffset = (utcMs) => {
              const parts = dtf.formatToParts(new Date(utcMs));
              const res = {};
              for (let i = 0; i < parts.length; i++) {
                const p = parts[i];
                if (p.type !== 'literal') res[p.type] = p.value;
              }
              const cphUtc = Date.UTC(
                parseInt(res.year, 10),
                parseInt(res.month, 10) - 1,
                parseInt(res.day, 10),
                parseInt(res.hour, 10) % 24,
                parseInt(res.minute, 10),
                parseInt(res.second, 10)
              );
              return cphUtc - utcMs;
            };

            const toUtc = (year, month, day, hour = 7, min = 0, sec = 0) => {
              const guess = Date.UTC(year, month - 1, day, hour, min, sec);
              const o1 = getOffset(guess);
              const cand = guess - o1;
              const o2 = getOffset(cand);
              return guess - o2;
            };

            const getParts = (ts) => {
              const parts = dtf.formatToParts(new Date(ts));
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
            };

            const parts = getParts(nowMs);
            const today7amMs = toUtc(parts.year, parts.month, parts.day, 7, 0, 0);

            let curDailyMs, nextDailyMs;
            if (nowMs >= today7amMs) {
              curDailyMs = today7amMs;
              const tomorrowParts = getParts(today7amMs + 28 * 3600 * 1000);
              nextDailyMs = toUtc(tomorrowParts.year, tomorrowParts.month, tomorrowParts.day, 7, 0, 0);
            } else {
              const yesterdayParts = getParts(today7amMs - 12 * 3600 * 1000);
              curDailyMs = toUtc(yesterdayParts.year, yesterdayParts.month, yesterdayParts.day, 7, 0, 0);
              nextDailyMs = today7amMs;
            }

            const WEEKDAY_INDEX = { 'Mon': 0, 'Tue': 1, 'Wed': 2, 'Thu': 3, 'Fri': 4, 'Sat': 5, 'Sun': 6 };
            const dayOfWeek = WEEKDAY_INDEX[parts.weekday] ?? 0;
            let curWeeklyMs, nextWeeklyMs;

            if (dayOfWeek === 0 && nowMs < today7amMs) {
              nextWeeklyMs = today7amMs;
              const prevMonParts = getParts(today7amMs - 7 * 24 * 3600 * 1000 + 4 * 3600 * 1000);
              curWeeklyMs = toUtc(prevMonParts.year, prevMonParts.month, prevMonParts.day, 7, 0, 0);
            } else {
              const daysSinceMon = dayOfWeek;
              const thisMonApprox = today7amMs - daysSinceMon * 24 * 3600 * 1000;
              const thisMonParts = getParts(thisMonApprox + 4 * 3600 * 1000);
              curWeeklyMs = toUtc(thisMonParts.year, thisMonParts.month, thisMonParts.day, 7, 0, 0);

              const daysUntilNextMon = 7 - daysSinceMon;
              const nextMonApprox = today7amMs + daysUntilNextMon * 24 * 3600 * 1000;
              const nextMonParts = getParts(nextMonApprox + 4 * 3600 * 1000);
              nextWeeklyMs = toUtc(nextMonParts.year, nextMonParts.month, nextMonParts.day, 7, 0, 0);
            }

            return {
              serverTime: nowMs,
              daily: {
                currentResetMs: curDailyMs,
                nextResetMs: nextDailyMs,
                remainingMs: Math.max(0, nextDailyMs - nowMs)
              },
              weekly: {
                currentResetMs: curWeeklyMs,
                nextResetMs: nextWeeklyMs,
                remainingMs: Math.max(0, nextWeeklyMs - nowMs)
              }
            };
          } catch (_) {
            return null;
          }
        }

        formatRemainingResetCountdown(remainingMs) {
          if (remainingMs <= 0) return '00:00:00';
          const totalSec = Math.floor(remainingMs / 1000);
          const days = Math.floor(totalSec / 86400);
          const hours = Math.floor((totalSec % 86400) / 3600);
          const minutes = Math.floor((totalSec % 3600) / 60);
          const seconds = totalSec % 60;
          const pad = (n) => String(n).padStart(2, '0');

          if (days > 0) {
            return `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
          }
          return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
        }

        updateResetTimerUI() {
          const nowMs = Date.now() + (this.clientServerTimeOffset || 0);
          let b = this.resetBoundaries;

          // Recompute boundaries if expired or not yet initialized
          if (!b || !b.daily || !b.weekly || nowMs >= b.daily.nextResetMs || nowMs >= b.weekly.nextResetMs) {
            b = this.computeLocalResetBoundaries(nowMs);
            if (b) this.resetBoundaries = b;
            // If a reset rollover occurred while page is open, refresh leaderboard data
            if (!this._isLeaderboardRollingOver) {
              this._isLeaderboardRollingOver = true;
              setTimeout(() => {
                this._isLeaderboardRollingOver = false;
                this.fetchLeaderboards();
              }, 1200);
            }
          }

          const tf = this.activeTimeframeTab || 'all';
          const badgeEl = document.getElementById('lb-reset-timer-badge');
          const iconEl = document.getElementById('lb-timer-icon');
          const labelEl = document.getElementById('lb-timer-label');
          const clockEl = document.getElementById('lb-timer-clock');
          const goPillEl = document.getElementById('gameover-lb-timer-pill');

          if (!b) return;

          const remainingDaily = Math.max(0, (b.daily?.nextResetMs || nowMs) - nowMs);
          const remainingWeekly = Math.max(0, (b.weekly?.nextResetMs || nowMs) - nowMs);

          const strDaily = this.formatRemainingResetCountdown(remainingDaily);
          const strWeekly = this.formatRemainingResetCountdown(remainingWeekly);

          if (tf === 'daily') {
            if (badgeEl) {
              badgeEl.className = 'lb-reset-timer-badge is-daily';
              badgeEl.title = `Daily Leaderboard resets every day at 07:00 Danish Time (Europe/Copenhagen). Next reset in ${strDaily}.`;
            }
            if (iconEl) iconEl.textContent = '🌅';
            if (labelEl) labelEl.textContent = 'Daily Reset in:';
            if (clockEl) clockEl.textContent = strDaily;
            if (goPillEl) goPillEl.textContent = `⏳ Daily Reset in: ${strDaily}`;
          } else if (tf === 'weekly') {
            if (badgeEl) {
              badgeEl.className = 'lb-reset-timer-badge is-weekly';
              badgeEl.title = `Weekly Leaderboard resets every Monday at 07:00 Danish Time (Europe/Copenhagen). Next reset in ${strWeekly}.`;
            }
            if (iconEl) iconEl.textContent = '📅';
            if (labelEl) labelEl.textContent = 'Weekly Reset in:';
            if (clockEl) clockEl.textContent = strWeekly;
            if (goPillEl) goPillEl.textContent = `⏳ Weekly Reset in: ${strWeekly}`;
          } else {
            // All-Time
            if (badgeEl) {
              badgeEl.className = 'lb-reset-timer-badge is-all';
              badgeEl.title = 'All-Time Hall of Fame: Permanent high scores that never expire.';
            }
            if (iconEl) iconEl.textContent = '👑';
            if (labelEl) labelEl.textContent = 'All Time:';
            if (clockEl) clockEl.textContent = 'Permanent 🏆';
            if (goPillEl) goPillEl.textContent = '👑 All Time: Permanent 🏆';
          }
        }

        setLoggedInUser(user, token) {
          this.currentUser = user;
          this.authToken = token;
          this._cosmeticsVersion = Number(user && user.cosmeticsVersion) || 0;
          this._localRecordsVersion = Number(user && user.recordsVersion) || 0;
          this._pendingBirdSkinSave = null;
          this._pendingPipeSkinSave = null;
          this._pendingBgSkinSave = null;
          localStorage.setItem('flappy3d_token', token);
          if (user && user.username) {
            this.rememberClientAccount(user.username);
          }
          if (typeof this.flushPendingRunFinishes === 'function') {
            setTimeout(() => this.flushPendingRunFinishes(), 200);
          }

          const authBox = document.getElementById('auth-form-box');
          if (authBox) authBox.style.display = 'none';
          const accLayout = document.getElementById('account-body-layout');
          if (accLayout) {
            accLayout.classList.remove('is-guest-split');
            accLayout.classList.add('is-logged-in');
          }

          document.getElementById('profile-summary-box').style.display = 'flex';
          document.getElementById('profile-name-text').textContent = user.username;
          const statusPill = document.querySelector('#profile-summary-box .profile-status-pill');
          if (statusPill) {
            statusPill.textContent = '🟢 Online & Authenticated';
            statusPill.style.color = '#10b981';
          }
          document.querySelectorAll('.btn-logout, #hud-logout-btn').forEach(b => { b.style.display = 'inline-block'; });
          const capsuleNameEl = document.getElementById('capsule-username');
          if (capsuleNameEl) capsuleNameEl.textContent = user.username;
          document.getElementById('hud-username').textContent = `👤 ${user.username}`;

          const dockAccLabel = document.getElementById('dock-account-label');
          if (dockAccLabel) dockAccLabel.textContent = user.username;
          const lobbyAuthText = document.getElementById('lobby-auth-text');
          if (lobbyAuthText) lobbyAuthText.innerHTML = `👋 Logged in as <strong>${user.username}</strong> • 🟢 Synced`;
          const lobbyAuthBtn = document.getElementById('btn-lobby-auth-action');
          if (lobbyAuthBtn) lobbyAuthBtn.textContent = '👤 My Account';

          // Only the user MeDonut has access to the Database button & manager!
          const dbBtn = document.getElementById('btn-open-database');
          const isMeDonut = Boolean(user && user.username && user.username.toLowerCase() === 'medonut');
          if (isMeDonut) {
            try { localStorage.setItem('flappy3d_admin_unlocked', '1'); } catch (_) {}
          }
          if (dbBtn) {
            dbBtn.style.display = isMeDonut ? 'inline-flex' : 'none';
          }

          this.toggleGuestLoginModal(false);

          if (user.records) {
            this.localRecords = {
              easy: Number(user.records.easy) || 0,
              medium: Number(user.records.medium) || 0,
              hard: Number(user.records.hard) || 0,
              extreme: Number(user.records.extreme) || 0
            };
            this.saveLocalRecords();
          }

          this.mergeProgressionFromServer(user);
          this.reconcileTrollQuests();

          const skinObj = BIRD_SKINS.find(s => s.id === (user.selectedSkin || this.selectedSkinId));
          if (skinObj && this.isCosmeticUnlocked(skinObj)) {
            this.applySkin(skinObj.id, false);
          } else {
            this.applySkin('classic', false);
            if (this.authToken) {
              this.apiRequest('/api/skin', 'POST', { skinId: 'classic' }).catch(() => {});
            }
          }

          const pipeObj = PIPE_SKINS.find(p => p.id === (user.selectedPipeSkin || this.selectedPipeSkinId));
          if (pipeObj && this.isCosmeticUnlocked(pipeObj)) {
            this.applyPipeSkin(pipeObj.id, false);
          } else {
            this.applyPipeSkin('classic_pipe', false);
            if (this.authToken) {
              this.apiRequest('/api/skin', 'POST', { pipeSkinId: 'classic_pipe' }).catch(() => {});
            }
          }

          if (typeof BACKGROUND_SKINS !== 'undefined' && Array.isArray(BACKGROUND_SKINS) && typeof this.applyBackgroundSkin === 'function') {
            const targetBgId = user.selectedBackground || this.selectedBackgroundId || 'bg_classic';
            const bgObj = BACKGROUND_SKINS.find(b => b.id === targetBgId);
            if (bgObj && this.isCosmeticUnlocked(bgObj)) {
              this.applyBackgroundSkin(bgObj.id, false);
            } else {
              this.applyBackgroundSkin('bg_classic', false);
              if (this.authToken) {
                this.apiRequest('/api/skin', 'POST', { backgroundSkinId: 'bg_classic' }).catch(() => {});
              }
            }
          }

          this.validateAndReconcileEquippedSkins();
          if (user.avatarSkinId) {
            this.avatarSkinId = user.avatarSkinId;
            try { localStorage.setItem('flappy3d_avatar_skin', user.avatarSkinId); } catch (_) {}
          }
          this.updateAllProfilePictures();
          this.updateProfileRecordPills();
          this.renderAllCosmeticGrids();
          this.renderLeaderboard();
          if (typeof this.updateDuelShopCoinsUI === 'function') {
            this.updateDuelShopCoinsUI(user.duelCoins);
          }
          if (typeof this.renderDuelCasesShop === 'function') {
            this.renderDuelCasesShop();
          }
          if (typeof this.updatePiratePassBanners === 'function') {
            this.updatePiratePassBanners();
          }
          if (typeof this.checkAndTriggerPendingPirateAnimation === 'function') {
            this.checkAndTriggerPendingPirateAnimation();
          }
          if (this.chat && typeof this.chat.updateAdminToolsVisibility === 'function') {
            this.chat.updateAdminToolsVisibility();
          }
        }

        clearLoggedInUser(showGuestPrompt = true) {
          this.currentUser = null;
          this.authToken = null;
          this._cosmeticsVersion = 0;
          this._pendingBirdSkinSave = null;
          this._pendingPipeSkinSave = null;
          this._pendingBgSkinSave = null;
          this._lastLocalBirdSkinChangeAt = 0;
          this._lastLocalPipeSkinChangeAt = 0;
          this._lastLocalBgSkinChangeAt = 0;
          this.prefetchedRun = null;
          this.prefetchPromise = null;
          this.prefetchingDifficulty = null;
          this.localRecords = { easy: 0, medium: 0, hard: 0, extreme: 0 };
          this.saveLocalRecords();
          localStorage.removeItem('flappy3d_token');

          const dbBtn = document.getElementById('btn-open-database');
          if (dbBtn) {
            dbBtn.style.display = 'none';
          }

          const authBox = document.getElementById('auth-form-box');
          if (authBox) authBox.style.display = 'flex';
          const accLayout = document.getElementById('account-body-layout');
          if (accLayout) {
            accLayout.classList.add('is-guest-split');
            accLayout.classList.remove('is-logged-in');
          }

          document.getElementById('profile-summary-box').style.display = 'flex';
          document.getElementById('profile-name-text').textContent = 'Guest Player';
          const statusPill2 = document.querySelector('#profile-summary-box .profile-status-pill');
          if (statusPill2) {
            statusPill2.textContent = '⚪ Guest Session (Local Records)';
            statusPill2.style.color = '';
          }
          document.querySelectorAll('.btn-logout, #hud-logout-btn').forEach(b => { b.style.display = 'none'; });
          const capsuleNameEl2 = document.getElementById('capsule-username');
          if (capsuleNameEl2) capsuleNameEl2.textContent = 'Guest Player';
          document.getElementById('hud-username').textContent = 'Guest';

          const dockAccLabel2 = document.getElementById('dock-account-label');
          if (dockAccLabel2) dockAccLabel2.textContent = 'Login';
          const lobbyAuthText2 = document.getElementById('lobby-auth-text');
          if (lobbyAuthText2) lobbyAuthText2.innerHTML = '👤 Playing as <strong>Guest</strong>';
          const lobbyAuthBtn2 = document.getElementById('btn-lobby-auth-action');
          if (lobbyAuthBtn2) lobbyAuthBtn2.textContent = '🔑 Log In / Register';
          this.updateAllProfilePictures();
          this.updateProfileRecordPills();
          this.renderAllCosmeticGrids();
          this.renderLeaderboard();
          if (typeof this.updateDuelShopCoinsUI === 'function') {
            this.updateDuelShopCoinsUI(0);
          }
          this._pendingPirateTokenReveal = null;
          if (typeof this.updatePiratePassBanners === 'function') {
            this.updatePiratePassBanners();
          }
          if (this.chat && typeof this.chat.updateAdminToolsVisibility === 'function') {
            this.chat.updateAdminToolsVisibility();
          }
          if (typeof this.renderDuelCasesShop === 'function') {
            this.renderDuelCasesShop();
          }

          if (showGuestPrompt && !this.isAccountBanned) {
            this.toggleGuestLoginModal(true);
          }
        }

        setProfileAvatar(birdSkinId) {
          const skin = BIRD_SKINS.find(s => s.id === birdSkinId);
          if (!skin) return;
          this.avatarSkinId = birdSkinId;
          try {
            localStorage.setItem('flappy3d_avatar_skin', birdSkinId);
          } catch (_) {}

          if (this.currentUser) {
            this.currentUser.avatarSkinId = birdSkinId;
          }

          if (this.authToken) {
            this.apiRequest('/api/user/set-avatar', 'POST', { avatarSkinId: birdSkinId }).catch(() => {});
          }

          this.updateAllProfilePictures();
          if (this.activeBirdSpotlightSkin) {
            this.renderSpotlightBox('bird-skin-spotlight', this.activeBirdSpotlightSkin, false);
          }
          const toast = document.getElementById('unlock-toast');
          if (toast) {
            toast.textContent = `🖼️ Profile picture set to ${skin.name}!`;
            toast.classList.add('visible');
            setTimeout(() => { toast.classList.remove('visible'); }, 3000);
          }
        }

        updateAllProfilePictures() {
          const currentId = this.avatarSkinId || (this.currentUser && this.currentUser.avatarSkinId) || this.selectedSkinId || 'classic';
          const skin = BIRD_SKINS.find(s => s.id === currentId) || BIRD_SKINS[0];
          if (!skin) return;

          const hexBody = '#' + skin.body.toString(16).padStart(6, '0');
          const hexWing = '#' + skin.wing.toString(16).padStart(6, '0');
          const gradientStyle = `linear-gradient(135deg, ${hexBody} 45%, ${hexWing} 100%)`;

          const capsuleAvatars = document.querySelectorAll('.capsule-avatar, #capsule-avatar');
          capsuleAvatars.forEach(el => {
            el.textContent = skin.emoji;
            el.style.background = gradientStyle;
            el.style.borderRadius = '50%';
            el.style.display = 'inline-flex';
            el.style.alignItems = 'center';
            el.style.justifyContent = 'center';
            el.style.width = '26px';
            el.style.height = '26px';
            el.style.fontSize = '14px';
            el.style.boxShadow = `0 2px 8px ${hexBody}66`;
            el.title = `Profile Picture: ${skin.name}`;
          });

          const heroAvatar = document.getElementById('profile-avatar-emoji');
          if (heroAvatar) {
            heroAvatar.textContent = skin.emoji;
            heroAvatar.style.background = gradientStyle;
            heroAvatar.style.display = 'flex';
            heroAvatar.style.alignItems = 'center';
            heroAvatar.style.justifyContent = 'center';
            heroAvatar.style.boxShadow = `0 6px 20px ${hexBody}88`;
            heroAvatar.title = `Profile Picture: ${skin.name}`;
          }

          const pubAvatar = document.getElementById('public-profile-avatar');
          if (pubAvatar && pubAvatar.dataset && pubAvatar.dataset.isSelf === 'true') {
            pubAvatar.textContent = skin.emoji;
            pubAvatar.style.background = gradientStyle;
          }
        }

        stopPublicProfileBackgroundLoop() {
          if (this._publicProfileBgTimer) {
            clearInterval(this._publicProfileBgTimer);
            this._publicProfileBgTimer = null;
          }
          if (this._publicProfileBgRaf) {
            cancelAnimationFrame(this._publicProfileBgRaf);
            this._publicProfileBgRaf = null;
          }
          const vidEl = document.getElementById('public-profile-bg-video');
          if (vidEl) {
            try { vidEl.pause(); } catch (_) {}
            try { vidEl.removeAttribute('src'); vidEl.load(); } catch (_) {}
            vidEl.style.display = 'none';
          }
          if (this._publicProfileBgObjUrl) {
            try { URL.revokeObjectURL(this._publicProfileBgObjUrl); } catch (_) {}
            this._publicProfileBgObjUrl = null;
          }
        }

        applyPublicProfileBackground(profileData) {
          this.stopPublicProfileBackgroundLoop();
          const cardEl = document.getElementById('public-profile-card');
          const canvasEl = document.getElementById('public-profile-bg-canvas');
          const imgEl = document.getElementById('public-profile-bg-img');
          const vidEl = document.getElementById('public-profile-bg-video');
          const bgSwatch = document.getElementById('public-bg-swatch');
          const bgName = document.getElementById('public-bg-name');
          if (!cardEl || !canvasEl || !imgEl) return;

          const allBgs = (typeof BACKGROUND_SKINS !== 'undefined' && Array.isArray(BACKGROUND_SKINS)) ? BACKGROUND_SKINS : [];
          const bgId = (profileData && profileData.selectedBackground) || 'bg_classic';
          const bgSkin = allBgs.find(b => b.id === bgId) || allBgs[0] || {
            id: 'bg_classic',
            name: 'Classic Skybox (Default)',
            emoji: '🌤️',
            colors: ['#7dd3fc', '#3898d8', '#1e1136'],
            pattern: 'default_theme',
            animated: false
          };

          // Reset background elements
          canvasEl.style.display = 'none';
          imgEl.style.display = 'none';
          imgEl.removeAttribute('src');
          if (vidEl) {
            vidEl.style.display = 'none';
          }
          cardEl.classList.add('has-equipped-bg');

          // Update Background Loadout tile
          if (bgName) {
            bgName.textContent = bgSkin.name || 'Classic Skybox';
          }
          if (bgSwatch) {
            bgSwatch.innerHTML = '';
            bgSwatch.style.backgroundSize = '';
            bgSwatch.style.backgroundPosition = '';
            const c = bgSkin.colors || ['#3898d8', '#7dd3fc', '#1e1136'];
            bgSwatch.style.background = bgSkin.pattern === 'solid'
              ? c[0]
              : `linear-gradient(135deg, ${c[0]} 0%, ${c[1] || c[0]} 55%, ${c[2] || c[1] || c[0]} 100%)`;
            bgSwatch.textContent = bgSkin.emoji || '🌤️';
          }

          // 1. Custom Uploaded Picture or Drawn Background
          const customImgSrc = bgSkin.id === 'bg_custom_image'
            ? (profileData && profileData.customBackgroundImage)
            : (bgSkin.id === 'bg_custom_draw' ? (profileData && profileData.customBackgroundDrawing) : null);
          if (customImgSrc && typeof customImgSrc === 'string') {
            imgEl.src = customImgSrc;
            imgEl.style.display = 'block';
            if (bgSwatch) {
              bgSwatch.textContent = '';
              bgSwatch.style.background = `url("${customImgSrc.replace(/"/g, '%22')}") center/cover no-repeat`;
            }
            return;
          }

          // 2. Custom HD Video Background (real trimmed video OR legacy frame loop)
          if (bgSkin.id === 'bg_custom_video') {
            const vidObj = profileData && profileData.customBackgroundVideo;
            if (vidObj && typeof vidObj.videoDataUrl === 'string' && vidObj.videoDataUrl.length > 32 && vidEl) {
              if (vidObj.poster && bgSwatch) {
                bgSwatch.textContent = '';
                bgSwatch.style.background = `url("${vidObj.poster.replace(/"/g, '%22')}") center/cover no-repeat`;
              }
              const blobUrl = (typeof this.dataUrlToBlobUrlSafe === 'function')
                ? this.dataUrlToBlobUrlSafe(vidObj.videoDataUrl)
                : null;
              this._publicProfileBgObjUrl = blobUrl || null;
              vidEl.muted = true;
              vidEl.playsInline = true;
              vidEl.loop = true;
              if (vidObj.poster) vidEl.poster = vidObj.poster;
              vidEl.src = blobUrl || vidObj.videoDataUrl;
              vidEl.style.display = 'block';

              const trimStart = Math.max(0, Number(vidObj.startSec) || 0);
              const trimEnd = Number(vidObj.endSec) || 0;
              vidEl.onloadedmetadata = () => {
                if (trimStart > 0) {
                  try { vidEl.currentTime = trimStart; } catch (_) {}
                }
                vidEl.play().catch(() => {});
              };
              vidEl.play().catch(() => {});

              this._publicProfileBgTimer = setInterval(() => {
                const modal = document.getElementById('player-public-profile-modal');
                if (!modal || !modal.classList.contains('active')) {
                  this.stopPublicProfileBackgroundLoop();
                  return;
                }
                if (vidEl.readyState >= 2) {
                  const rawDur = (Number.isFinite(vidEl.duration) && vidEl.duration > 0) ? vidEl.duration : 30;
                  const maxEnd = (trimEnd > trimStart + 0.1)
                    ? Math.min(rawDur, trimEnd, trimStart + 30.0)
                    : Math.min(rawDur, trimStart + 30.0);
                  if (vidEl.currentTime < trimStart - 0.08 || vidEl.currentTime >= maxEnd - 0.05) {
                    try { vidEl.currentTime = trimStart; } catch (_) {}
                  }
                }
              }, 100);
              return;
            }

            const frames = (vidObj && Array.isArray(vidObj.frames)) ? vidObj.frames.filter(Boolean).slice(0, 60) : [];
            if (frames.length > 0) {
              imgEl.src = frames[0];
              imgEl.style.display = 'block';
              if (bgSwatch) {
                bgSwatch.textContent = '';
                bgSwatch.style.background = `url("${frames[0].replace(/"/g, '%22')}") center/cover no-repeat`;
              }
              if (frames.length > 1) {
                const targetFps = Math.max(8, Math.min(30, Number(vidObj.fps) || 24));
                let frameIdx = 0;
                this._publicProfileBgTimer = setInterval(() => {
                  const modal = document.getElementById('player-public-profile-modal');
                  if (!modal || !modal.classList.contains('active')) {
                    this.stopPublicProfileBackgroundLoop();
                    return;
                  }
                  frameIdx = (frameIdx + 1) % frames.length;
                  imgEl.src = frames[frameIdx];
                }, Math.round(1000 / targetFps));
              }
              return;
            }
          }

          // 3. Preset Classic, Solid, Static Pattern & Animated Procedural Backgrounds on Canvas
          canvasEl.style.display = 'block';
          const ctx = canvasEl.getContext('2d');
          if (!ctx) return;
          const w = canvasEl.width || 512;
          const h = canvasEl.height || 512;

          if (bgSkin.id === 'bg_classic' || bgSkin.pattern === 'default_theme') {
            const themeName = (this.settings && this.settings.theme) || 'dark';
            const grad = ctx.createLinearGradient(0, 0, 0, h);
            if (themeName === 'light') {
              grad.addColorStop(0, '#38bdf8');
              grad.addColorStop(0.55, '#7dd3fc');
              grad.addColorStop(1, '#bae6fd');
            } else if (themeName === 'cyber') {
              grad.addColorStop(0, '#1e1136');
              grad.addColorStop(0.55, '#3b0764');
              grad.addColorStop(1, '#0f172a');
            } else {
              grad.addColorStop(0, '#0284c7');
              grad.addColorStop(0.55, '#3898d8');
              grad.addColorStop(1, '#0f172a');
            }
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);
            return;
          }

          if (bgSkin.pattern === 'solid' && typeof bgSkin.bgHex === 'number') {
            const hex = '#' + bgSkin.bgHex.toString(16).padStart(6, '0');
            ctx.fillStyle = hex;
            ctx.fillRect(0, 0, w, h);
            return;
          }

          if (typeof drawBackgroundPatternToCanvas === 'function') {
            const startMs = Date.now();
            drawBackgroundPatternToCanvas(bgSkin, ctx, w, h, 0);
            if (bgSkin.animated) {
              this._publicProfileBgTimer = setInterval(() => {
                const modal = document.getElementById('player-public-profile-modal');
                if (!modal || !modal.classList.contains('active')) {
                  this.stopPublicProfileBackgroundLoop();
                  return;
                }
                const elapsedSec = (Date.now() - startMs) / 1000;
                drawBackgroundPatternToCanvas(bgSkin, ctx, w, h, elapsedSec);
              }, 60);
            }
          } else {
            const c = bgSkin.colors || ['#3898d8', '#7dd3fc', '#1e1136'];
            const grad = ctx.createLinearGradient(0, 0, w, h);
            grad.addColorStop(0, c[0]);
            grad.addColorStop(0.55, c[1] || c[0]);
            grad.addColorStop(1, c[2] || c[1] || c[0]);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);
          }
        }

        async openPublicProfileModal(username) {
          const modal = document.getElementById('player-public-profile-modal');
          if (!modal) return;

          const cleanName = String(username || '').trim();
          if (!cleanName) return;
          const reqId = (this._publicProfileReqId = (this._publicProfileReqId || 0) + 1);
          this.stopPublicProfileBackgroundLoop();

          // Clear previous player's backdrop immediately while fetching
          const prevImg = document.getElementById('public-profile-bg-img');
          const prevCanvas = document.getElementById('public-profile-bg-canvas');
          const cardEl = document.getElementById('public-profile-card');
          if (prevImg) { prevImg.style.display = 'none'; prevImg.removeAttribute('src'); }
          if (prevCanvas) { prevCanvas.style.display = 'none'; }
          if (cardEl) { cardEl.classList.remove('has-equipped-bg'); }

          modal.style.display = 'flex';
          modal.classList.add('active');

          const unameEl = document.getElementById('public-profile-username');
          if (unameEl) unameEl.textContent = cleanName;
          const badgeEl = document.getElementById('public-profile-badge');
          if (badgeEl) badgeEl.textContent = cleanName.toLowerCase() === 'medonut' ? '👑 SERVER ADMIN & DEV' : '⭐ VERIFIED PILOT';
          const joinedEl = document.getElementById('public-profile-joined');
          if (joinedEl) joinedEl.textContent = 'Fetching player records...';

          let profileData = null;
          try {
            const res = await this.apiRequest(`/api/user/profile?username=${encodeURIComponent(cleanName)}`);
            if (res && res.profile) profileData = res.profile;
          } catch (_) {}

          if (this._publicProfileReqId !== reqId) return;

          if (!profileData) {
            const isSelf = Boolean(this.currentUser && this.currentUser.username && this.currentUser.username.toLowerCase() === cleanName.toLowerCase());
            const easyEntry = (this.leaderboards.easy || []).find(e => e.username.toLowerCase() === cleanName.toLowerCase());
            const medEntry = (this.leaderboards.medium || []).find(e => e.username.toLowerCase() === cleanName.toLowerCase());
            const hardEntry = (this.leaderboards.hard || []).find(e => e.username.toLowerCase() === cleanName.toLowerCase());
            const extremeEntry = (this.leaderboards.extreme || []).find(e => e.username.toLowerCase() === cleanName.toLowerCase());

            const easyRank = easyEntry ? `#${(this.leaderboards.easy || []).indexOf(easyEntry) + 1}` : 'Unranked';
            const medRank = medEntry ? `#${(this.leaderboards.medium || []).indexOf(medEntry) + 1}` : 'Unranked';
            const hardRank = hardEntry ? `#${(this.leaderboards.hard || []).indexOf(hardEntry) + 1}` : 'Unranked';
            const extremeRank = extremeEntry ? `#${(this.leaderboards.extreme || []).indexOf(extremeEntry) + 1}` : 'Unranked';

            profileData = {
              username: cleanName,
              records: {
                easy: easyEntry ? easyEntry.score : 0,
                medium: medEntry ? medEntry.score : 0,
                hard: hardEntry ? hardEntry.score : 0,
                extreme: extremeEntry ? extremeEntry.score : 0
              },
              selectedSkin: isSelf ? (this.selectedSkinId || 'classic') : ((easyEntry && easyEntry.skin) || (cleanName.toLowerCase() === 'medonut' ? 'sakura' : 'classic')),
              selectedPipeSkin: isSelf ? (this.selectedPipeSkinId || 'classic_pipe') : (cleanName.toLowerCase() === 'medonut' ? 'glacier_pipe' : 'classic_pipe'),
              selectedBackground: isSelf ? (this.selectedBackgroundId || 'bg_classic') : 'bg_classic',
              customBackgroundImage: isSelf ? ((this.currentUser && this.currentUser.customBackgroundImage) || this._localCustomImageDataUrl || null) : null,
              customBackgroundDrawing: isSelf ? ((this.currentUser && this.currentUser.customBackgroundDrawing) || this._localCustomDrawingDataUrl || null) : null,
              customBackgroundVideo: isSelf ? ((this.currentUser && this.currentUser.customBackgroundVideo) || this._localCustomVideoObj || null) : null,
              avatarSkinId: isSelf ? (this.avatarSkinId || this.selectedSkinId || 'classic') : (cleanName.toLowerCase() === 'medonut' ? 'sakura' : 'classic'),
              createdAt: Date.now() - 86400000 * 14,
              totalRuns: (easyEntry ? 1 : 0) + (medEntry ? 1 : 0) + (hardEntry ? 1 : 0) + (extremeEntry ? 1 : 0),
              ranks: { easy: easyRank, medium: medRank, hard: hardRank, extreme: extremeRank }
            };
          }

          this.applyPublicProfileBackground(profileData);

          const avatarSkin = BIRD_SKINS.find(s => s.id === (profileData.avatarSkinId || profileData.selectedSkin)) || BIRD_SKINS[0];
          const avatarEl = document.getElementById('public-profile-avatar');
          if (avatarEl && avatarSkin) {
            const hexBody = '#' + avatarSkin.body.toString(16).padStart(6, '0');
            const hexWing = '#' + avatarSkin.wing.toString(16).padStart(6, '0');
            avatarEl.textContent = avatarSkin.emoji;
            avatarEl.style.background = `linear-gradient(135deg, ${hexBody} 45%, ${hexWing} 100%)`;
            avatarEl.style.boxShadow = `0 6px 20px ${hexBody}88`;
            avatarEl.dataset.isSelf = (this.currentUser && this.currentUser.username.toLowerCase() === cleanName.toLowerCase()) ? 'true' : 'false';
          }

          if (joinedEl) {
            const dateStr = profileData.createdAt ? new Date(profileData.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Verified Flier';
            joinedEl.textContent = `Member since ${dateStr}`;
          }

          const birdSkin = BIRD_SKINS.find(s => s.id === profileData.selectedSkin) || BIRD_SKINS[0];
          const pipeSkin = PIPE_SKINS.find(p => p.id === profileData.selectedPipeSkin) || PIPE_SKINS[0];

          const birdSwatch = document.getElementById('public-bird-swatch');
          const birdName = document.getElementById('public-bird-name');
          if (birdSwatch && birdSkin) {
            const hexBody = '#' + birdSkin.body.toString(16).padStart(6, '0');
            const hexWing = '#' + birdSkin.wing.toString(16).padStart(6, '0');
            birdSwatch.textContent = birdSkin.emoji;
            birdSwatch.style.background = `linear-gradient(135deg, ${hexBody} 45%, ${hexWing} 100%)`;
          }
          if (birdName && birdSkin) {
            birdName.textContent = birdSkin.name;
          }

          const pipeSwatch = document.getElementById('public-pipe-swatch');
          const pipeName = document.getElementById('public-pipe-name');
          if (pipeSwatch && pipeSkin) {
            pipeSwatch.textContent = pipeSkin.emoji;
            pipeSwatch.style.background = `linear-gradient(90deg, ${pipeSkin.colors[0]} 0%, ${pipeSkin.colors[2]} 50%, ${pipeSkin.colors[1]} 100%)`;
          }
          if (pipeName && pipeSkin) {
            pipeName.textContent = pipeSkin.name;
          }

          const recEasy = document.getElementById('public-rec-easy');
          const recMed = document.getElementById('public-rec-med');
          const recHard = document.getElementById('public-rec-hard');
          const recExtreme = document.getElementById('public-rec-extreme');
          const rankEasy = document.getElementById('public-rank-easy');
          const rankMed = document.getElementById('public-rank-med');
          const rankHard = document.getElementById('public-rank-hard');
          const rankExtreme = document.getElementById('public-rank-extreme');

          if (recEasy) recEasy.textContent = `${profileData.records?.easy || 0} pts`;
          if (recMed) recMed.textContent = `${profileData.records?.medium || 0} pts`;
          if (recHard) recHard.textContent = `${profileData.records?.hard || 0} pts`;
          if (recExtreme) recExtreme.textContent = `${profileData.records?.extreme || 0} pts`;

          if (rankEasy) rankEasy.textContent = `Rank ${profileData.ranks?.easy || '--'}`;
          if (rankMed) rankMed.textContent = `Rank ${profileData.ranks?.medium || '--'}`;
          if (rankHard) rankHard.textContent = `Rank ${profileData.ranks?.hard || '--'}`;
          if (rankExtreme) rankExtreme.textContent = `Rank ${profileData.ranks?.extreme || '--'}`;

          const runsStat = document.getElementById('public-stat-runs');
          const skinsStat = document.getElementById('public-stat-skins');
          const top100Stat = document.getElementById('public-stat-top100');
          if (runsStat) runsStat.textContent = String(profileData.totalRuns || 1);
          if (skinsStat) skinsStat.textContent = cleanName.toLowerCase() === 'medonut' ? '96/96 (Master)' : 'Active Collector';
          if (top100Stat) {
            let top100Count = 0;
            if (profileData.ranks?.easy && profileData.ranks.easy.startsWith('#')) top100Count++;
            if (profileData.ranks?.medium && profileData.ranks.medium.startsWith('#')) top100Count++;
            if (profileData.ranks?.hard && profileData.ranks.hard.startsWith('#')) top100Count++;
            if (profileData.ranks?.extreme && profileData.ranks.extreme.startsWith('#')) top100Count++;
            top100Stat.textContent = `${top100Count} Modes`;
          }

          // Render Ranked Duels Summary & Full Match History (3-round breakdown + opponent + ELO delta)
          const duelSumEl = document.getElementById('public-duel-summary');
          const duelListEl = document.getElementById('public-duel-history-list');
          const dStats = profileData.duelStats || { duelElo: 1000, duelWins: 0, duelLosses: 0, duelDraws: 0, duelMatches: 0, duelBestMatchPoints: 0 };
          if (duelSumEl) {
            duelSumEl.innerHTML = '';
            const mkPill = (txt, cls = 'public-duel-pill') => {
              const sp = document.createElement('span');
              sp.className = cls;
              sp.textContent = txt;
              return sp;
            };
            duelSumEl.append(
              mkPill(`🏆 ${dStats.duelElo ?? 1000} 1v1 ELO`, 'public-duel-pill elo'),
              mkPill(`⚔️ ${dStats.duelWins || 0}W - ${dStats.duelLosses || 0}L${(dStats.duelDraws || 0) > 0 ? ` - ${dStats.duelDraws}D` : ''}`),
              mkPill(`👥 ${dStats.duel2v2Elo ?? 1000} 2v2 ELO`, 'public-duel-pill elo'),
              mkPill(`👥 ${dStats.duel2v2Wins || 0}W - ${dStats.duel2v2Losses || 0}L${(dStats.duel2v2Draws || 0) > 0 ? ` - ${dStats.duel2v2Draws}D` : ''}`),
              mkPill(`🔥 Best: ${dStats.duelBestMatchPoints || 0} pts`)
            );
          }
          if (duelListEl) {
            const history = Array.isArray(profileData.rankedDuelHistory) ? profileData.rankedDuelHistory : [];
            duelListEl.innerHTML = '';
            if (history.length === 0) {
              const emptyDiv = document.createElement('div');
              emptyDiv.className = 'public-duel-meta';
              emptyDiv.textContent = 'No completed ranked duels recorded yet.';
              duelListEl.appendChild(emptyDiv);
            } else {
              for (const m of history) {
                const row = document.createElement('div');
                const outCls = (m.outcome === 'win' || m.outcome === 'loss' || m.outcome === 'draw') ? m.outcome : '';
                row.className = `public-duel-row ${outCls}`;

                const topDiv = document.createElement('div');
                topDiv.className = 'public-duel-top';
                const badge = m.outcome === 'win' ? '🏆 WIN' : (m.outcome === 'loss' ? '💀 LOSS' : (m.outcome === 'draw' ? '🤝 DRAW' : '⚔️ MATCH'));
                const oppScoreStr = (m.oppTotal !== null && m.oppTotal !== undefined) ? ` (${m.myTotal} - ${m.oppTotal} pts)` : ` (${m.myTotal} pts)`;
                const leftSpan = document.createElement('span');
                leftSpan.textContent = `${badge} vs ${m.opponent || 'Opponent'}${oppScoreStr}`;

                const eloSpan = document.createElement('span');
                if (m.eloRecorded && typeof m.eloDelta === 'number') {
                  const sign = m.eloDelta >= 0 ? `+${m.eloDelta}` : `${m.eloDelta}`;
                  eloSpan.className = `public-duel-elo-tag ${m.eloDelta > 0 ? 'pos' : (m.eloDelta < 0 ? 'neg' : 'flat')}`;
                  eloSpan.textContent = `${m.oldElo ?? '?'}→${m.newElo ?? '?'} (${sign} ELO)`;
                } else {
                  eloSpan.className = 'public-duel-elo-tag flat';
                  eloSpan.textContent = 'Past Ranked Match';
                }
                topDiv.append(leftSpan, eloSpan);

                const mr = m.myRounds || {};
                const or = m.oppRounds;
                const modesDiv = document.createElement('div');
                modesDiv.className = 'public-duel-modes';
                const myLine = `You: 🟢 E ${mr.easy?.raw || 0} (${mr.easy?.pts || 0}) • 🟡 M ${mr.medium?.raw || 0} (${mr.medium?.pts || 0}) • 🔴 H ${mr.hard?.raw || 0} (${mr.hard?.pts || 0}) • ⚡ X ${mr.extreme?.raw || 0} (${mr.extreme?.pts || 0})`;
                modesDiv.textContent = myLine;

                row.append(topDiv, modesDiv);
                if (or) {
                  const oppDiv = document.createElement('div');
                  oppDiv.className = 'public-duel-modes';
                  oppDiv.style.opacity = '0.82';
                  oppDiv.textContent = `${m.opponent}: 🟢 E ${or.easy?.raw || 0} (${or.easy?.pts || 0}) • 🟡 M ${or.medium?.raw || 0} (${or.medium?.pts || 0}) • 🔴 H ${or.hard?.raw || 0} (${or.hard?.pts || 0}) • ⚡ X ${or.extreme?.raw || 0} (${or.extreme?.pts || 0})`;
                  row.appendChild(oppDiv);
                }

                const metaDiv = document.createElement('div');
                metaDiv.className = 'public-duel-meta';
                const coinsTxt = (m.eloRecorded && m.coinsEarned > 0) ? ` • 🪙 +${m.coinsEarned} coins` : '';
                metaDiv.textContent = `🕒 ${m.readableAt || ''}${coinsTxt}`;
                row.appendChild(metaDiv);

                duelListEl.appendChild(row);
              }
            }
          }
        }

        closePublicProfileModal() {
          this.stopPublicProfileBackgroundLoop();
          const modal = document.getElementById('player-public-profile-modal');
          if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
          }
        }

        toggleGuestLoginModal(forceOpen) {
          const modal = document.getElementById('guest-login-modal');
          if (!modal) return;
          const isOpen = modal.classList.contains('active') || modal.classList.contains('visible') || modal.style.display === 'flex';
          const next = typeof forceOpen === 'boolean' ? forceOpen : !isOpen;
          modal.classList.toggle('active', next);
          modal.classList.toggle('visible', next);
          modal.style.display = next ? 'flex' : 'none';
        }

        async handleGuestModalAuth(mode) {
          const usernameInput = document.getElementById('guest-modal-username');
          const passwordInput = document.getElementById('guest-modal-password');
          const msgEl = document.getElementById('guest-modal-message');
          if (!usernameInput || !passwordInput || !msgEl) return;

          const username = usernameInput.value.trim();
          const password = passwordInput.value;

          if (!username) {
            msgEl.className = 'auth-msg error';
            msgEl.textContent = 'Please enter a username (2-20 characters).';
            return;
          }
          if (!password) {
            msgEl.className = 'auth-msg error';
            msgEl.textContent = 'Please enter a password.';
            return;
          }

          msgEl.className = 'auth-msg';
          msgEl.textContent = mode === 'register' ? 'Creating account...' : 'Logging in (connecting to server)...';

          try {
            let data;
            if (mode === 'smart') {
              // Try login first; if 401 (Account not found), automatically register!
              try {
                data = await this.apiRequest('/api/login', 'POST', { username, password });
              } catch (loginErr) {
                if (loginErr.message && (loginErr.message.toLowerCase().includes('not found') || loginErr.message.includes('401'))) {
                  msgEl.textContent = 'Account not found — creating new account...';
                  data = await this.apiRequest('/api/register', 'POST', {
                    username,
                    password,
                    records: this.localRecords
                  });
                } else {
                  throw loginErr;
                }
              }
            } else {
              const endpoint = mode === 'register' ? '/api/register' : '/api/login';
              data = await this.apiRequest(endpoint, 'POST', {
                username,
                password,
                records: this.localRecords
              });
            }
            passwordInput.value = '';
            msgEl.className = 'auth-msg success';
            msgEl.textContent = `Welcome, ${data.user.username}!`;
            this.setLoggedInUser(data.user, data.token);
            if (data.leaderboards) {
              this.leaderboards = data.leaderboards;
              this.renderLeaderboard();
            }
            this.toggleGuestLoginModal(false);
          } catch (err) {
            msgEl.className = 'auth-msg error';
            msgEl.textContent = err.message;
          }
        }

        updateProfileRecordPills() {
          const easyBest = this.getBestForDifficulty('easy');
          const medBest = this.getBestForDifficulty('medium');
          const hardBest = this.getBestForDifficulty('hard');
          const extremeBest = this.getBestForDifficulty('extreme');
          const anyBest = this.getHighestScoreAnyMode();

          const recEasyEl = document.getElementById('rec-easy');
          if (recEasyEl) recEasyEl.textContent = String(easyBest);
          const recMedEl = document.getElementById('rec-medium');
          if (recMedEl) recMedEl.textContent = String(medBest);
          const recHardEl = document.getElementById('rec-hard');
          if (recHardEl) recHardEl.textContent = String(hardBest);
          const recExtremeEl = document.getElementById('rec-extreme');
          if (recExtremeEl) recExtremeEl.textContent = String(extremeBest);
          const recAnyEl = document.getElementById('rec-any');
          if (recAnyEl) recAnyEl.textContent = String(anyBest);

          const {
            birds: birdsTotal,
            pipes: pipesTotal,
            bgs: bgsTotal,
            unlockedBirds,
            unlockedPipes,
            unlockedBgs,
            totalUnlocked,
            totalCosmetics,
            totalPct
          } = this.getCosmeticCollectionCounts();

          const badgeEl = document.getElementById('unlocked-count-badge');
          if (badgeEl) badgeEl.textContent = `🎨 ${totalUnlocked}/${totalCosmetics} Owned (${totalPct}%)`;

          // Dynamically update top-right profile capsule badge, nav dock badge, and locker tab counts (including Backgrounds!)
          const capsuleCountEl = document.getElementById('capsule-owned-count');
          if (capsuleCountEl) capsuleCountEl.textContent = `🎨 ${totalUnlocked}/${totalCosmetics}`;
          const dockSkinsBadgeEl = document.getElementById('dock-skins-badge');
          if (dockSkinsBadgeEl) dockSkinsBadgeEl.textContent = `${totalUnlocked}/${totalCosmetics}`;
          const tabBirdBtnEl = document.getElementById('tab-btn-bird-skins');
          if (tabBirdBtnEl) tabBirdBtnEl.innerHTML = `<span>🐦</span> Bird Skins (${unlockedBirds}/${birdsTotal})`;
          const tabPipeBtnEl = document.getElementById('tab-btn-pipe-skins');
          if (tabPipeBtnEl) tabPipeBtnEl.innerHTML = `<span>🏗️</span> Pipe Skins (${unlockedPipes}/${pipesTotal})`;
          const tabBgBtnEl = document.getElementById('tab-btn-bg-skins');
          if (tabBgBtnEl && bgsTotal > 0) {
            tabBgBtnEl.innerHTML = `<span>🌄</span> Backgrounds (${unlockedBgs}/${bgsTotal})`;
          }
          const gotoLockerBtnEl = document.getElementById('btn-account-goto-locker');
          if (gotoLockerBtnEl) gotoLockerBtnEl.textContent = `🎨 Open Skins Locker (${totalUnlocked}/${totalCosmetics})`;

          // Determine Pilot Rank Title for Profile & Stats
          let rankTitle = '🌱 Rookie Flyer';
          if (hardBest >= 55 || anyBest >= 95 || totalUnlocked >= 55) {
            rankTitle = '👑 Godlike Grandmaster';
          } else if (hardBest >= 35 || anyBest >= 65 || totalUnlocked >= 38) {
            rankTitle = '💎 Mythic Sky Ace';
          } else if (anyBest >= 30 || totalUnlocked >= 22) {
            rankTitle = '🥇 Gold Aviator';
          } else if (anyBest >= 15 || totalUnlocked >= 10) {
            rankTitle = '🥈 Silver Glider';
          } else if (anyBest >= 5 || totalUnlocked >= 4) {
            rankTitle = '🥉 Bronze Wing';
          }
          const rankPillEl = document.getElementById('profile-rank-pill');
          if (rankPillEl) rankPillEl.textContent = rankTitle;

          const profMasteryFill = document.getElementById('profile-mastery-bar-fill');
          if (profMasteryFill) profMasteryFill.style.width = `${totalPct}%`;
          const profMasteryPct = document.getElementById('profile-mastery-pct');
          if (profMasteryPct) profMasteryPct.textContent = `${totalUnlocked} / ${totalCosmetics} Skins (${totalPct}%)`;

          const easyBirdsCount = BIRD_SKINS.filter(s => s.reqMode === 'easy').length;
          const medBirdsCount = BIRD_SKINS.filter(s => s.reqMode === 'medium').length;
          const hardBirdsCount = BIRD_SKINS.filter(s => s.reqMode === 'hard').length;
          const lbBirdsCount = BIRD_SKINS.filter(s => s.reqMode === 'leaderboard').length;
          const pokeBirdsCount = BIRD_SKINS.filter(s => s.reqMode === 'pokemon').length;
          const memeBirdsCount = BIRD_SKINS.filter(s => s.reqMode === 'meme').length;

          const easyPipesCount = PIPE_SKINS.filter(p => p.reqMode === 'easy').length;
          const medPipesCount = PIPE_SKINS.filter(p => p.reqMode === 'medium').length;
          const hardPipesCount = PIPE_SKINS.filter(p => p.reqMode === 'hard').length;
          const pokePipesCount = PIPE_SKINS.filter(p => p.reqMode === 'pokemon').length;
          const memePipesCount = PIPE_SKINS.filter(p => p.reqMode === 'meme').length;

          // Update difficulty button meta pills (Personal Best + Average Score)
          const modesStats = (this.careerStats && this.careerStats.modes) || {};
          const getAvgStr = (mKey) => {
            const m = modesStats[mKey];
            return (m && m.runs > 0) ? (m.totalScore / m.runs).toFixed(1) : '0.0';
          };
          const getRunsCount = (mKey) => {
            const m = modesStats[mKey];
            return (m && m.runs) ? m.runs : 0;
          };
          const overallRuns = (this.careerStats && this.careerStats.totalRuns) || 0;
          const overallScore = (this.careerStats && this.careerStats.totalScore) || 0;
          const overallFlaps = (this.careerStats && this.careerStats.totalFlaps) || 0;
          const overallAvg = overallRuns > 0 ? (overallScore / overallRuns).toFixed(1) : '0.0';
          const overallFlapsPerPipe = overallScore > 0 ? (overallFlaps / overallScore).toFixed(1) : '—';

          // Update Profile Mode Record Meta Pills
          const recEasyMeta = document.getElementById('rec-easy-meta');
          if (recEasyMeta) recEasyMeta.textContent = `Avg: ${getAvgStr('easy')} pts • ${getRunsCount('easy')} Flights`;
          const recMedMeta = document.getElementById('rec-med-meta');
          if (recMedMeta) recMedMeta.textContent = `Avg: ${getAvgStr('medium')} pts • ${getRunsCount('medium')} Flights`;
          const recHardMeta = document.getElementById('rec-hard-meta');
          if (recHardMeta) recHardMeta.textContent = `Avg: ${getAvgStr('hard')} pts • ${getRunsCount('hard')} Flights`;
          const recExtMeta = document.getElementById('rec-extreme-meta');
          if (recExtMeta) recExtMeta.textContent = `Avg: ${getAvgStr('extreme')} pts • ${getRunsCount('extreme')} Flights`;
          const recAnyMeta = document.getElementById('rec-any-meta');
          if (recAnyMeta) recAnyMeta.textContent = `Avg: ${overallAvg} pts • ${overallRuns} Total Runs`;

          // Update Profile Active 3D Loadout Showcase & Avatar
          const activeBird = BIRD_SKINS.find(s => s.id === this.selectedSkinId) || BIRD_SKINS[0];
          const activePipe = PIPE_SKINS.find(p => p.id === this.selectedPipeSkinId) || PIPE_SKINS[0];
          const profAvatarEl = document.getElementById('profile-avatar-emoji');
          if (profAvatarEl && activeBird) {
            profAvatarEl.textContent = activeBird.emoji || '🐤';
            profAvatarEl.style.display = 'flex';
            profAvatarEl.style.alignItems = 'center';
            profAvatarEl.style.justifyContent = 'center';
            const hexBody = '#' + activeBird.body.toString(16).padStart(6, '0');
            const hexWing = '#' + activeBird.wing.toString(16).padStart(6, '0');
            profAvatarEl.style.background = `linear-gradient(135deg, ${hexBody} 50%, ${hexWing} 100%)`;
          }
          const eqBirdIcon = document.getElementById('profile-eq-bird-icon');
          if (eqBirdIcon && activeBird) {
            eqBirdIcon.textContent = activeBird.emoji;
            const hexBody = '#' + activeBird.body.toString(16).padStart(6, '0');
            const hexWing = '#' + activeBird.wing.toString(16).padStart(6, '0');
            eqBirdIcon.style.background = `linear-gradient(135deg, ${hexBody} 55%, ${hexWing} 100%)`;
          }
          const eqBirdName = document.getElementById('profile-eq-bird-name');
          if (eqBirdName && activeBird) eqBirdName.textContent = activeBird.name;
          const eqBirdTier = document.getElementById('profile-eq-bird-tier');
          if (eqBirdTier && activeBird) {
            eqBirdTier.textContent = activeBird.rarity;
            eqBirdTier.className = `rarity-tag rarity-${activeBird.rarity}`;
          }

          const eqPipeIcon = document.getElementById('profile-eq-pipe-icon');
          if (eqPipeIcon && activePipe) {
            eqPipeIcon.textContent = activePipe.emoji;
            eqPipeIcon.style.background = `linear-gradient(135deg, ${activePipe.colors[0]} 0%, ${activePipe.colors[2]} 50%, ${activePipe.colors[1]} 100%)`;
          }
          const eqPipeName = document.getElementById('profile-eq-pipe-name');
          if (eqPipeName && activePipe) eqPipeName.textContent = activePipe.name;
          const eqPipeTier = document.getElementById('profile-eq-pipe-tier');
          if (eqPipeTier && activePipe) {
            eqPipeTier.textContent = activePipe.rarity;
            eqPipeTier.className = `rarity-tag rarity-${activePipe.rarity}`;
          }

          if (typeof BACKGROUND_SKINS !== 'undefined' && Array.isArray(BACKGROUND_SKINS)) {
            const activeBg = BACKGROUND_SKINS.find(b => b.id === (this.selectedBackgroundId || 'bg_classic')) || BACKGROUND_SKINS[0];
            const eqBgIcon = document.getElementById('profile-eq-bg-icon');
            if (eqBgIcon && activeBg) {
              eqBgIcon.textContent = activeBg.emoji || '🌤️';
              const c = activeBg.colors || ['#3898d8', '#7dd3fc'];
              eqBgIcon.style.background = `linear-gradient(135deg, ${c[0]} 0%, ${c[1] || c[0]} 100%)`;
            }
            const eqBgName = document.getElementById('profile-eq-bg-name');
            if (eqBgName && activeBg) eqBgName.textContent = activeBg.name;
            const eqBgTier = document.getElementById('profile-eq-bg-tier');
            if (eqBgTier && activeBg) {
              eqBgTier.textContent = activeBg.rarity;
              eqBgTier.className = `rarity-tag rarity-${activeBg.rarity}`;
            }
          }

          // Update Profile Career & Quest Telemetry Counters
          const allCosmetics = [...BIRD_SKINS, ...PIPE_SKINS];
          const pokeOwned = allCosmetics.filter(i => i.reqMode === 'pokemon' && this.isCosmeticUnlocked(i)).length;
          const pokeTotal = pokeBirdsCount + pokePipesCount;
          const memeOwned = allCosmetics.filter(i => i.reqMode === 'meme' && this.isCosmeticUnlocked(i)).length;
          const memeTotal = memeBirdsCount + memePipesCount;

          const setElText = (id, txt) => {
            const el = document.getElementById(id);
            if (el) el.textContent = txt;
          };
          setElText('prof-stat-runs', String(overallRuns));
          setElText('prof-stat-pipes', String(overallScore));
          setElText('prof-stat-flaps', String(overallFlaps));
          setElText('prof-stat-efficiency', `${overallFlapsPerPipe}`);
          setElText('prof-stat-pokemon', `${pokeOwned} / ${pokeTotal}`);
          setElText('prof-stat-meme', `${memeOwned} / ${memeTotal}`);

          const metaEasy = document.getElementById('diff-meta-easy');
          const metaMed = document.getElementById('diff-meta-medium');
          const metaHard = document.getElementById('diff-meta-hard');
          const easyRec = (this.leaderboards && this.leaderboards.easy && this.leaderboards.easy[0] && this.leaderboards.easy[0].score) || 109;
          const easyRecUser = (this.leaderboards && this.leaderboards.easy && this.leaderboards.easy[0] && this.leaderboards.easy[0].username) || 'MeDonut';
          const medRec = (this.leaderboards && this.leaderboards.medium && this.leaderboards.medium[0] && this.leaderboards.medium[0].score) || 42;
          const medRecUser = (this.leaderboards && this.leaderboards.medium && this.leaderboards.medium[0] && this.leaderboards.medium[0].username) || 'joslor11';
          const hardRec = (this.leaderboards && this.leaderboards.hard && this.leaderboards.hard[0] && this.leaderboards.hard[0].score) || 27;
          const hardRecUser = (this.leaderboards && this.leaderboards.hard && this.leaderboards.hard[0] && this.leaderboards.hard[0].username) || 'MeDonut';

          if (metaEasy) metaEasy.innerHTML = `🏆 Record: ${easyRec} (${easyRecUser}) • 👤 Best: ${easyBest} • ${easyBirdsCount + easyPipesCount} Skins`;
          if (metaMed) metaMed.innerHTML = `🏆 Record: ${medRec} (${medRecUser}) • 👤 Best: ${medBest} • ${medBirdsCount + medPipesCount} Skins`;
          if (metaHard) metaHard.innerHTML = `🏆 Record: ${hardRec} (${hardRecUser}) • 👤 Best: ${hardBest} • ${hardBirdsCount + hardPipesCount} Skins`;

          // Update Special EXTREME Mode Banner Card (40 Easy + 20 Medium + 15 Hard Gate)
          const extReqs = (typeof this.getExtremeUnlockReqs === 'function')
            ? this.getExtremeUnlockReqs()
            : ((typeof CONFIG !== 'undefined' && CONFIG.difficulties && CONFIG.difficulties.extreme && CONFIG.difficulties.extreme.unlockReqs) || { easy: 40, medium: 20, hard: 15 });
          const extProg = (typeof this.getExtremeUnlockProgress === 'function')
            ? this.getExtremeUnlockProgress()
            : { easy: easyBest, medium: medBest, hard: hardBest, reqs: extReqs, unlocked: easyBest >= extReqs.easy && medBest >= extReqs.medium && hardBest >= extReqs.hard };
          const extUnlocked = Boolean(extProg.unlocked);
          const inActiveDuelMatch = Boolean(
            this.activeDuelLobbyId &&
            (this.duelRoundPlaying || (this.activeDuelLobby && this.activeDuelLobby.status !== 'waiting' && this.activeDuelLobby.status !== 'finished'))
          );
          if (this.selectedDifficulty === 'extreme' && !extUnlocked && !inActiveDuelMatch && this.state !== GAME_STATE.PLAYING) {
            this.selectedDifficulty = 'medium';
            document.querySelectorAll('#difficulty-selector .diff-btn').forEach(b => {
              b.classList.toggle('active', b.getAttribute('data-diff') === 'medium');
            });
          }
          const extCard = document.getElementById('diff-card-extreme');
          const extTag = document.getElementById('extreme-lock-pill');
          const metaExt = document.getElementById('diff-meta-extreme');
          const extProgWrap = document.getElementById('extreme-unlock-progress-wrap');
          const extTopRec = (this.leaderboards && this.leaderboards.extreme && this.leaderboards.extreme[0]);
          const extRecText = extTopRec ? `${extTopRec.score} (${extTopRec.username})` : 'Be #1!';
          if (extCard) {
            extCard.classList.toggle('is-locked', !extUnlocked);
            extCard.classList.toggle('is-unlocked', extUnlocked);
          }
          if (extTag) {
            extTag.textContent = extUnlocked ? 'UNLOCKED • 60 FPS' : '🔒 LOCKED';
            extTag.className = 'mode-tag-pill ' + (extUnlocked ? 'tag-extreme-open' : 'tag-extreme-locked');
          }
          if (extProgWrap) {
            const cEasy = Math.min(extReqs.easy, extProg.easy);
            const cMed = Math.min(extReqs.medium, extProg.medium);
            const cHard = Math.min(extReqs.hard, extProg.hard);
            const pctEasy = Math.min(1, cEasy / extReqs.easy);
            const pctMed = Math.min(1, cMed / extReqs.medium);
            const pctHard = Math.min(1, cHard / extReqs.hard);
            const totalPct = Math.round(((pctEasy + pctMed + pctHard) / 3) * 100);
            const eChip = document.getElementById('extreme-prog-easy');
            const mChip = document.getElementById('extreme-prog-med');
            const hChip = document.getElementById('extreme-prog-hard');
            const fillEl = document.getElementById('extreme-unlock-bar-fill');
            if (eChip) {
              eChip.textContent = `${cEasy >= extReqs.easy ? '✓' : ''} Easy ${cEasy}/${extReqs.easy}`.trim();
              eChip.classList.toggle('done', cEasy >= extReqs.easy);
            }
            if (mChip) {
              mChip.textContent = `${cMed >= extReqs.medium ? '✓' : ''} Med ${cMed}/${extReqs.medium}`.trim();
              mChip.classList.toggle('done', cMed >= extReqs.medium);
            }
            if (hChip) {
              hChip.textContent = `${cHard >= extReqs.hard ? '✓' : ''} Hard ${cHard}/${extReqs.hard}`.trim();
              hChip.classList.toggle('done', cHard >= extReqs.hard);
            }
            if (fillEl) fillEl.style.width = `${totalPct}%`;
            extProgWrap.style.display = extUnlocked ? 'none' : 'flex';
          }
          if (metaExt) {
            metaExt.innerHTML = extUnlocked
              ? `🏆 Record: ${extRecText} • 👤 Best: ${extremeBest} • Exact 30-FP @ 60 FPS`
              : `🔒 Reach ${extReqs.easy} Easy, ${extReqs.medium} Med & ${extReqs.hard} Hard to Unlock • 🏆 #1: ${extRecText}`;
          }

          // Update filter button counts for Bird Skins (Spacious 4x2 grid)
          const bAll = document.getElementById('bird-filter-all');
          const bOwned = document.getElementById('bird-filter-owned');
          const bLocked = document.getElementById('bird-filter-locked');
          const bLb = document.getElementById('bird-filter-leaderboard');
          const bPokemon = document.getElementById('bird-filter-pokemon');
          const bEasy = document.getElementById('bird-filter-easy');
          const bMed = document.getElementById('bird-filter-medium');
          const bHard = document.getElementById('bird-filter-hard');
          const bMeme = document.getElementById('bird-filter-meme');
          if (bAll) bAll.textContent = `✨ All (${BIRD_SKINS.length})`;
          if (bOwned) bOwned.textContent = `✅ Owned (${unlockedBirds})`;
          if (bLocked) bLocked.textContent = `🔒 Locked (${BIRD_SKINS.length - unlockedBirds})`;
          if (bLb) bLb.textContent = `🏆 Leaderboard (${lbBirdsCount})`;
          if (bPokemon) bPokemon.textContent = `🔴 Pokémon (${pokeBirdsCount})`;
          if (bEasy) bEasy.textContent = `🟢 Easy (${easyBirdsCount})`;
          if (bMed) bMed.textContent = `🟡 Medium (${medBirdsCount})`;
          if (bHard) bHard.textContent = `🔴 Hard (${hardBirdsCount})`;
          if (bMeme) bMeme.textContent = `😂 Meme (${memeBirdsCount})`;

          const bgAll = document.getElementById('bg-filter-all');
          const bgOwned = document.getElementById('bg-filter-owned');
          const bgLocked = document.getElementById('bg-filter-locked');
          if (bgAll && bgsTotal > 0) bgAll.textContent = `✨ All (${bgsTotal})`;
          if (bgOwned && bgsTotal > 0) bgOwned.textContent = `✅ Owned (${unlockedBgs})`;
          if (bgLocked && bgsTotal > 0) bgLocked.textContent = `🔒 Locked (${Math.max(0, bgsTotal - unlockedBgs)})`;

          // Update filter button counts for Pipe Skins (Spacious 4x2 grid)
          const pAll = document.getElementById('pipe-filter-all');
          const pOwned = document.getElementById('pipe-filter-owned');
          const pLocked = document.getElementById('pipe-filter-locked');
          const pPokemon = document.getElementById('pipe-filter-pokemon');
          const pEasy = document.getElementById('pipe-filter-easy');
          const pMed = document.getElementById('pipe-filter-medium');
          const pHard = document.getElementById('pipe-filter-hard');
          const pMeme = document.getElementById('pipe-filter-meme');
          if (pAll) pAll.textContent = `✨ All (${PIPE_SKINS.length})`;
          if (pOwned) pOwned.textContent = `✅ Owned (${unlockedPipes})`;
          if (pLocked) pLocked.textContent = `🔒 Locked (${PIPE_SKINS.length - unlockedPipes})`;
          if (pPokemon) pPokemon.textContent = `🔴 Pokémon (${pokePipesCount})`;
          if (pEasy) pEasy.textContent = `🟢 Easy (${easyPipesCount})`;
          if (pMed) pMed.textContent = `🟡 Medium (${medPipesCount})`;
          if (pHard) pHard.textContent = `🔴 Hard (${hardPipesCount})`;
          if (pMeme) pMeme.textContent = `😂 Meme (${memePipesCount})`;

          this.updateNextUnlockTracker();
        }

        updateNextUnlockTracker() {
          const mode = this.selectedDifficulty || 'medium';
          const modeLabel = (typeof CONFIG !== 'undefined' && CONFIG.difficulties && CONFIG.difficulties[mode])
            ? CONFIG.difficulties[mode].label
            : (mode.charAt(0).toUpperCase() + mode.slice(1));
          const titleEl = document.getElementById('next-unlock-title');
          if (titleEl) {
            titleEl.textContent = `🎯 Next Unlock Goals (${modeLabel} Mode)`;
          }

          // Find closest locked Bird Skin achievable in current difficulty (or any/pokemon mode)
          const lockedBirdsForMode = BIRD_SKINS.filter(s => !this.isCosmeticUnlocked(s) && s.reqMode !== 'leaderboard' && (s.reqMode === mode || s.reqMode === 'any' || s.reqMode === 'pokemon'));
          const fallbackLockedBirds = BIRD_SKINS.filter(s => !this.isCosmeticUnlocked(s) && s.reqMode !== 'leaderboard');
          const birdCandidates = lockedBirdsForMode.length > 0 ? lockedBirdsForMode : fallbackLockedBirds;
          birdCandidates.sort((a, b) => {
            const pA = this.getCosmeticProgress(a);
            const pB = this.getCosmeticProgress(b);
            return (pA.target - pA.current) - (pB.target - pB.current);
          });
          const nextBird = birdCandidates[0] || null;
          this.nextGoalBirdSkin = nextBird;

          const bNameEl = document.getElementById('next-bird-name');
          const bReqEl = document.getElementById('next-bird-req');
          const bFillEl = document.getElementById('next-bird-fill');
          if (nextBird && bNameEl && bReqEl && bFillEl) {
            const prog = this.getCosmeticProgress(nextBird);
            bNameEl.textContent = `${nextBird.emoji} ${nextBird.name}`;
            bReqEl.innerHTML = `<span>${nextBird.reqText}</span><span>${prog.current}/${prog.target}</span>`;
            bFillEl.style.width = `${prog.percent}%`;
          } else if (bNameEl && bReqEl && bFillEl) {
            bNameEl.textContent = `🎉 All ${BIRD_SKINS.length} Birds Unlocked!`;
            bReqEl.innerHTML = `<span>100% Complete</span><span>${BIRD_SKINS.length}/${BIRD_SKINS.length}</span>`;
            bFillEl.style.width = `100%`;
          }

          // Find closest locked Pipe Skin achievable in current difficulty (or any/pokemon mode)
          const lockedPipesForMode = PIPE_SKINS.filter(p => !this.isCosmeticUnlocked(p) && (p.reqMode === mode || p.reqMode === 'any' || p.reqMode === 'pokemon'));
          const fallbackLockedPipes = PIPE_SKINS.filter(p => !this.isCosmeticUnlocked(p));
          const pipeCandidates = lockedPipesForMode.length > 0 ? lockedPipesForMode : fallbackLockedPipes;
          pipeCandidates.sort((a, b) => {
            const pA = this.getCosmeticProgress(a);
            const pB = this.getCosmeticProgress(b);
            return (pA.target - pA.current) - (pB.target - pB.current);
          });
          const nextPipe = pipeCandidates[0] || null;
          this.nextGoalPipeSkin = nextPipe;

          const pNameEl = document.getElementById('next-pipe-name');
          const pReqEl = document.getElementById('next-pipe-req');
          const pFillEl = document.getElementById('next-pipe-fill');
          if (nextPipe && pNameEl && pReqEl && pFillEl) {
            const prog = this.getCosmeticProgress(nextPipe);
            pNameEl.textContent = `${nextPipe.emoji} ${nextPipe.name}`;
            pReqEl.innerHTML = `<span>${nextPipe.reqText}</span><span>${prog.current}/${prog.target}</span>`;
            pFillEl.style.width = `${prog.percent}%`;
          } else if (pNameEl && pReqEl && pFillEl) {
            pNameEl.textContent = `🎉 All ${PIPE_SKINS.length} Pipes Unlocked!`;
            pReqEl.innerHTML = `<span>100% Complete</span><span>${PIPE_SKINS.length}/${PIPE_SKINS.length}</span>`;
            pFillEl.style.width = `100%`;
          }
        }

        getCosmeticProgress(item) {
          if (item.reqMode === 'leaderboard') {
            if (this.isCosmeticUnlocked(item)) {
              return { current: 1, target: 1, percent: 100 };
            }
            const myRank = this.getCurrentPlayerUniqueLeaderboardRank(item.lbMode, item.lbTimeframe);
            const qualifiesNow = myRank > 0 && (myRank === 1 || myRank === item.lbRank);
            if (qualifiesNow && (item.lbTimeframe === 'daily' || item.lbTimeframe === 'weekly')) {
              const resetWord = item.lbTimeframe === 'daily' ? 'Day Reset (07:00)' : 'Week Reset (Mon 07:00)';
              return {
                current: 1,
                target: 1,
                percent: 100,
                currentRank: myRank,
                pendingPeriodLabel: `Holding #${myRank} now — Unlocks at ${resetWord}!`
              };
            }
            return {
              current: 0,
              target: 1,
              percent: myRank > 0 ? (myRank <= 5 ? 60 : (myRank <= 15 ? 30 : 12)) : 0,
              currentRank: myRank
            };
          }
          if (item.kind === 'bg' || item.reqMode === 'case') {
            const owned = this.isCosmeticUnlocked(item) ? 1 : 0;
            return { current: owned, target: 1, percent: owned ? 100 : 0 };
          }
          if (item.reqMode === 'meme' && item.trollQuestId) {
            const tProg = this.getTrollQuestProgress(item.trollQuestId, item.reqScore);
            return { current: tProg.current, target: tProg.target, percent: tProg.percent };
          }
          if (item.reqMode === 'pokemon' && item.pokeQuestId) {
            const pProg = this.getPokemonQuestProgress(item.pokeQuestId);
            return { current: pProg.current, target: pProg.target, percent: pProg.percent };
          }
          if (item.reqScore <= 0) {
            return { current: 1, target: 1, percent: 100 };
          }
          const anyBest = this.getHighestScoreAnyMode();
          const modeBest = item.reqMode === 'any' ? anyBest : this.getBestForDifficulty(item.reqMode);
          const current = modeBest;
          const target = item.reqScore;
          const percent = Math.max(0, Math.min(100, Math.round((current / target) * 100)));
          return { current, target, percent };
        }

        async handleAuth(mode) {
          const usernameInput = document.getElementById('auth-username');
          const passwordInput = document.getElementById('auth-password');
          const msgEl = document.getElementById('auth-message');

          const username = usernameInput.value.trim();
          const password = passwordInput.value;

          if (!username) {
            msgEl.className = 'auth-msg error';
            msgEl.textContent = 'Please enter a username (2-20 characters).';
            return;
          }
          if (!password) {
            msgEl.className = 'auth-msg error';
            msgEl.textContent = 'Please enter a password.';
            return;
          }

          msgEl.className = 'auth-msg';
          msgEl.textContent = mode === 'register' ? 'Creating account...' : 'Logging in (connecting to server)...';

          try {
            let data;
            if (mode === 'smart') {
              // Try login first; if 401 (Account not found), automatically register!
              try {
                data = await this.apiRequest('/api/login', 'POST', { username, password });
              } catch (loginErr) {
                if (loginErr.message && (loginErr.message.toLowerCase().includes('not found') || loginErr.message.includes('401'))) {
                  msgEl.textContent = 'Account not found — creating new account...';
                  data = await this.apiRequest('/api/register', 'POST', {
                    username,
                    password,
                    records: this.localRecords
                  });
                } else {
                  throw loginErr;
                }
              }
            } else {
              const endpoint = mode === 'register' ? '/api/register' : '/api/login';
              data = await this.apiRequest(endpoint, 'POST', {
                username,
                password,
                records: this.localRecords
              });
            }
            passwordInput.value = '';
            msgEl.className = 'auth-msg success';
            msgEl.textContent = `Welcome, ${data.user.username}!`;
            this.setLoggedInUser(data.user, data.token);
            if (data.leaderboards) {
              this.leaderboards = data.leaderboards;
              this.renderLeaderboard();
            }
          } catch (err) {
            msgEl.className = 'auth-msg error';
            msgEl.textContent = err.message;
          }
        }

        async handleLogout() {
          if (this.authToken && this.currentUser) {
            try {
              await this.apiRequest('/api/user/quests-sync', 'POST', this.getProgressionSyncPayload());
            } catch (_) {}
          }
          try {
            await this.apiRequest('/api/logout', 'POST');
          } catch (_) {}
          try { localStorage.removeItem('flappy3d_quest_owner'); } catch (_) {}
          this.trollQuests = this.getEmptyTrollQuests();
          this.careerStats = this.getEmptyCareerStats();
          this.saveTrollQuests();
          this.saveCareerStats();
          this.clearLoggedInUser();
          this.validateAndReconcileEquippedSkins();
          this.applySkin(this.selectedSkinId || 'classic', false, true);
          this.applyPipeSkin(this.selectedPipeSkinId || 'classic_pipe', false, true);
          if (typeof this.applyBackgroundSkin === 'function') {
            this.selectedBackgroundId = 'bg_classic';
            try { localStorage.setItem('flappy3d_background_skin', 'bg_classic'); } catch (_) {}
            this.applyBackgroundSkin('bg_classic', false, true);
          }
        }

        renderLeaderboardRewardBanner() {
          const bannerEl = document.getElementById('lb-reward-banner');
          if (!bannerEl) return;
          const modeKey = this.activeLbTab || 'medium';
          const tfKey = this.activeTimeframeTab || 'all';
          const modeLabel = (CONFIG.difficulties[modeKey] && CONFIG.difficulties[modeKey].label) || modeKey;
          const tfLabel = tfKey === 'daily' ? 'Daily' : (tfKey === 'weekly' ? 'Weekly' : 'All-Time');
          const tfRule = tfKey === 'all'
            ? 'Live rank (lost if overtaken)'
            : (tfKey === 'daily' ? 'Won when Day ends (07:00)' : 'Won when Week ends (Mon 07:00)');
          const rewards = (typeof BIRD_SKINS !== 'undefined' && Array.isArray(BIRD_SKINS))
            ? BIRD_SKINS.filter(s => s && s.reqMode === 'leaderboard' && s.lbMode === modeKey && s.lbTimeframe === tfKey).sort((a, b) => a.lbRank - b.lbRank)
            : [];
          if (rewards.length === 0) {
            bannerEl.style.display = 'none';
            return;
          }
          bannerEl.style.display = 'flex';
          const medals = ['🥇 #1', '🥈 #2', '🥉 #3'];
          const chipsHtml = rewards.map((sk, idx) => {
            const owned = this.isCosmeticUnlocked(sk);
            return `<span class="lb-reward-chip ${owned ? 'owned' : ''}">${medals[idx] || '#' + sk.lbRank}: ${sk.emoji} ${sk.name}${owned ? ' ✓' : ''}</span>`;
          }).join('');
          bannerEl.innerHTML = `
            <span>🏆 <strong>${tfLabel} ${modeLabel} Skin Rewards</strong> · ${tfRule} · <em>1st gets all 3!</em></span>
            <div class="lb-reward-chips">${chipsHtml}</div>
          `;
          if (!bannerEl._boundClick) {
            bannerEl._boundClick = true;
            bannerEl.addEventListener('click', () => {
              this.switchView('skins');
              if (typeof this.openLockerWithFilter === 'function') {
                this.openLockerWithFilter('birds', 'leaderboard');
              }
            });
          }
        }

        renderLeaderboard(highlightEntryId = null) {
          if (typeof this.updateLeaderboardUniqueToggleUI === 'function') {
            this.updateLeaderboardUniqueToggleUI();
          }
          this.renderLeaderboardRewardBanner();
          const goEl = document.getElementById('gameover-screen');
          const goVisible = this.state === GAME_STATE.GAMEOVER ||
            this.state === GAME_STATE.CRASHING ||
            Boolean(goEl && goEl.classList.contains('active'));
          const lbViewVisible = !goVisible && this.currentAppView === 'leaderboard';

          if (lbViewVisible) {
            this.renderLeaderboardInto(
              document.getElementById('lb-list'),
              this.activeLbTab,
              highlightEntryId
            );
            this._dirtyLobbyLb = false;
          } else {
            this._dirtyLobbyLb = true;
          }

          if (goVisible) {
            const tfKey = this.activeTimeframeTab || 'all';
            const tfLabel = tfKey === 'daily' ? 'Daily' : (tfKey === 'weekly' ? 'Weekly' : 'All-Time');
            const goTitle = document.getElementById('gameover-lb-title');
            if (goTitle) {
              const label = CONFIG.difficulties[this.selectedDifficulty].label;
              goTitle.textContent = `🏆 Live Leaderboard (${tfLabel} · ${label})`;
            }
            this.renderLeaderboardInto(
              document.getElementById('gameover-lb-list'),
              this.selectedDifficulty,
              highlightEntryId
            );
            this._dirtyGameOverLb = false;
          } else {
            this._dirtyGameOverLb = true;
          }
        }

        renderLeaderboardInto(listEl, diffKey, highlightEntryId = null) {
          if (!listEl) return;
          const currentTf = this.activeTimeframeTab || 'all';
          const tfLeaderboard = this.timeframeLeaderboards && this.timeframeLeaderboards[currentTf];
          const rawEntries = (tfLeaderboard && Array.isArray(tfLeaderboard[diffKey]))
            ? tfLeaderboard[diffKey]
            : (currentTf === 'all' && this.leaderboards && Array.isArray(this.leaderboards[diffKey]) ? this.leaderboards[diffKey] : []);
          const label = CONFIG.difficulties[diffKey].label;
          const tfLabel = currentTf === 'daily' ? 'Daily' : (currentTf === 'weekly' ? 'Weekly' : 'All-Time');

          // Preserve scroll position so periodic leaderboard refreshes NEVER jump back to the top!
          const prevScrollTop = listEl.scrollTop || 0;

          listEl.innerHTML = '';

          // Filter to 1 record per player if unique toggle is turned on
          let entries = rawEntries;
          if (this.lbUniqueRecordsOnly) {
            const maxScoreMap = new Map();
            for (const item of rawEntries) {
              const uKey = (item.username || '').toLowerCase();
              const curMax = maxScoreMap.get(uKey);
              if (curMax === undefined || item.score > curMax) {
                maxScoreMap.set(uKey, item.score);
              }
            }

            const maxCountMap = new Map();
            for (const item of rawEntries) {
              const uKey = (item.username || '').toLowerCase();
              if (item.score === maxScoreMap.get(uKey)) {
                maxCountMap.set(uKey, (maxCountMap.get(uKey) || 0) + 1);
              }
            }

            const seenPlayers = new Set();
            const uniqueEntries = [];
            for (const item of rawEntries) {
              const uKey = (item.username || '').toLowerCase();
              if (!seenPlayers.has(uKey) && item.score === maxScoreMap.get(uKey)) {
                seenPlayers.add(uKey);
                uniqueEntries.push({
                  ...item,
                  repeatCount: maxCountMap.get(uKey) || 1
                });
              }
            }
            uniqueEntries.sort((a, b) => b.score - a.score);
            entries = uniqueEntries;
          }

          // 1. Dedicated "Your Standing" Header Card
          const standingCard = document.createElement('div');
          standingCard.className = 'lb-my-standing-card';
          
          let myIndex = -1;
          if (this.currentUser) {
            myIndex = entries.findIndex(e => e.username.toLowerCase() === this.currentUser.username.toLowerCase());
          }

          if (this.currentUser && myIndex !== -1) {
            const myEntry = entries[myIndex];
            standingCard.classList.add('is-ranked');
            const repeatSuffix = this.lbUniqueRecordsOnly && myEntry.repeatCount > 1 ? ` (${myEntry.repeatCount}x)` : '';
            standingCard.innerHTML = `
              <div class="standing-pill-left">
                <span class="standing-crown">⭐</span>
                <div>
                  <div class="standing-title">Your Verified ${tfLabel} ${label} Standing</div>
                  <strong class="standing-rank">Rank #${myIndex + 1} of ${entries.length} ${this.lbUniqueRecordsOnly ? '(Unique Players)' : (this.lbShowAllPlayers ? '(All Players)' : '(Top 100)')}</strong>
                </div>
              </div>
              <div class="standing-pill-right">
                <span class="standing-tag">YOUR ${currentTf === 'all' ? 'BEST' : (currentTf === 'daily' ? 'DAILY BEST' : 'WEEKLY BEST')}</span>
                <span class="standing-score">${myEntry.score}${repeatSuffix} pts</span>
              </div>
            `;
          } else if (this.currentUser) {
            const userBest = this.getBestForDifficulty(diffKey);
            standingCard.classList.add('not-ranked');
            const unrankedSub = currentTf === 'daily'
              ? (entries.length > 0 ? `No run submitted today yet. Play a run on ${label} to claim your daily rank (resets 07:00)!` : 'Be the first to submit a run today to claim #1!')
              : (currentTf === 'weekly'
                ? (entries.length > 0 ? `No run submitted this week yet. Play a run on ${label} to claim your weekly rank (resets Mon 07:00)!` : 'Be the first to submit a run this week to claim #1!')
                : (entries.length > 0 ? (this.lbShowAllPlayers ? `Play a run on ${label} to appear on the global leaderboard!` : `Score ${entries[entries.length - 1].score + 1}+ pts to enter the Top 100!`) : 'Submit a run to claim #1!'));

            standingCard.innerHTML = `
              <div class="standing-pill-left">
                <span class="standing-crown">🎯</span>
                <div>
                  <div class="standing-title">Your ${label} Best: <strong>${userBest} pts</strong></div>
                  <div class="standing-sub">${unrankedSub}</div>
                </div>
              </div>
              <div class="standing-pill-right">
                <span class="standing-tag unranked">${currentTf === 'all' ? (this.lbShowAllPlayers ? 'Unranked' : 'Unranked in Top 100') : `Unranked ${tfLabel}`}</span>
              </div>
            `;
          } else {
            standingCard.classList.add('guest');
            standingCard.innerHTML = `
              <div class="standing-pill-left">
                <span class="standing-crown">👤</span>
                <div>
                  <div class="standing-title">Playing as Guest</div>
                  <div class="standing-sub">Log in with your account to lock in your global rank!</div>
                </div>
              </div>
              <button type="button" class="standing-login-btn" id="lb-standing-login-btn">Log In</button>
            `;
          }
          listEl.appendChild(standingCard);

          const standingLoginBtn = standingCard.querySelector('#lb-standing-login-btn');
          if (standingLoginBtn) {
            standingLoginBtn.addEventListener('click', () => this.switchView('account'));
          }

          if (entries.length === 0) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'lb-empty';
            const tfDesc = currentTf === 'daily' ? 'today (since 07:00 Danish time)' : (currentTf === 'weekly' ? 'this week (since Monday 07:00 Danish time)' : 'all time');
            emptyEl.innerHTML = `No scores recorded on <strong>${label}</strong> for <strong>${tfDesc}</strong> yet.<br/>Be the first to set a record!`;
            listEl.appendChild(emptyEl);
            return;
          }

          const rawQuery = listEl.id === 'lb-list'
            ? ((this.lbSearchQuery !== undefined ? this.lbSearchQuery : (document.getElementById('lb-search-input')?.value || '')) || '').trim().toLowerCase()
            : '';

          let meRowElement = null;
          let matchedCount = 0;
          const isGameOverList = listEl.id === 'gameover-lb-list';
          const renderLimit = isGameOverList ? 50 : entries.length;
          const frag = document.createDocumentFragment();

          for (let idx = 0; idx < entries.length; idx++) {
            if (matchedCount >= renderLimit && !rawQuery) break;
            const item = entries[idx];
            const rankStr = `#${idx + 1}`;
            if (rawQuery) {
              const uname = (item.username || '').toLowerCase();
              const scoreStr = String(item.score);
              if (!uname.includes(rawQuery) && !rankStr.includes(rawQuery) && !scoreStr.includes(rawQuery)) {
                continue;
              }
            }
            matchedCount++;

            const row = document.createElement('div');
            const isMe = this.currentUser && this.currentUser.username.toLowerCase() === item.username.toLowerCase();
            const isLatestRun = highlightEntryId && item.id === highlightEntryId;
            row.className = 'lb-row' + (isMe ? ' me my-entry' : '') + (isLatestRun ? ' latest-run' : '');

            const rankEl = document.createElement('span');
            rankEl.className = 'lb-rank' + (idx < 3 ? ` rank-top rank-${idx + 1}` : '');
            rankEl.textContent = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : rankStr;

            const nameEl = document.createElement('span');
            nameEl.className = 'lb-player';
            
            const nameText = document.createElement('span');
            nameText.className = 'lb-player-name';
            nameText.textContent = item.username;
            nameText.title = `Click to view ${item.username}'s profile & stats`;
            nameText.addEventListener('click', (e) => {
              e.stopPropagation();
              this.openPublicProfileModal(item.username);
            });
            nameEl.appendChild(nameText);

            if (isMe) {
              const youBadge = document.createElement('span');
              youBadge.className = 'lb-you-badge';
              youBadge.textContent = '⭐ YOU';
              nameEl.appendChild(youBadge);
            }

            if (isLatestRun) {
              const justNowBadge = document.createElement('span');
              justNowBadge.className = 'lb-just-now-badge';
              justNowBadge.textContent = '⚡ Just Now!';
              nameEl.appendChild(justNowBadge);
            }

            const scoreEl = document.createElement('span');
            scoreEl.className = 'lb-score' + (isMe ? ' my-score' : '');
            if (this.lbUniqueRecordsOnly && item.repeatCount > 1) {
              scoreEl.innerHTML = `${item.score} <span class="lb-repeat-tag">(${item.repeatCount}x)</span>`;
            } else {
              scoreEl.textContent = String(item.score);
            }

            row.append(rankEl, nameEl, scoreEl);
            frag.appendChild(row);

            if (isMe && !meRowElement) {
              meRowElement = row;
            }
          }

          if (matchedCount === 0 && rawQuery) {
            const emptySearchEl = document.createElement('div');
            emptySearchEl.className = 'lb-empty';
            emptySearchEl.innerHTML = `🔍 No leaderboard players or scores match "<strong>${rawQuery}</strong>" on ${label}.`;
            frag.appendChild(emptySearchEl);
          }

          listEl.appendChild(frag);

          // Restore previous scroll position so scrolling down never jumps back to top after ~2s
          if (!highlightEntryId && prevScrollTop > 0) {
            listEl.scrollTop = prevScrollTop;
          } else if (highlightEntryId && meRowElement && listEl.id === 'lb-list') {
            setTimeout(() => {
              meRowElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 100);
          }
        }

        // ------------------------------------------------------------------------
        // BIRD SKINS, PIPE SKINS & DEDICATED PLAYER STATS MENU
        // ------------------------------------------------------------------------
        renderAllCosmeticGrids() {
          this.reconcileTrollQuests();
          this.validateAndReconcileEquippedSkins();
          if (!this.birdLockerFilter) this.birdLockerFilter = 'all';
          if (!this.pipeLockerFilter) this.pipeLockerFilter = 'all';
          if (!this.bgLockerFilter) this.bgLockerFilter = 'all';
          this.updateProfileRecordPills();
          this.renderStatsMenu();
          this.renderBirdSkinsGrid();
          this.renderPipeSkinsGrid();
          if (typeof this.renderBgSkinsGrid === 'function') {
            this.renderBgSkinsGrid();
          }
        }

        renderStatsMenu() {
          const container = document.getElementById('stats-scroll-area');
          if (!container) return;
          container.innerHTML = '';

          const easyBest = this.getBestForDifficulty('easy');
          const medBest = this.getBestForDifficulty('medium');
          const hardBest = this.getBestForDifficulty('hard');
          const extremeBest = this.getBestForDifficulty('extreme');
          const anyBest = this.getHighestScoreAnyMode();

          const {
            birds: birdsTotal,
            pipes: pipesTotal,
            bgs: bgsTotal,
            unlockedBirds,
            unlockedPipes,
            unlockedBgs,
            totalUnlocked,
            totalCosmetics,
            totalPct
          } = this.getCosmeticCollectionCounts();

          const mStats = (this.careerStats && this.careerStats.modes) || {};
          const getModeStat = (k) => mStats[k] || { runs: 0, totalScore: 0, totalFlaps: 0, lastScore: 0 };
          const calcAvg = (m) => m.runs > 0 ? (m.totalScore / m.runs).toFixed(1) : '0.0';
          const calcFlapsPerPipe = (m) => m.totalScore > 0 ? (m.totalFlaps / m.totalScore).toFixed(1) : '—';

          const easyM = getModeStat('easy');
          const medM  = getModeStat('medium');
          const hardM = getModeStat('hard');
          const extremeM = getModeStat('extreme');
          const overallRuns = (this.careerStats && this.careerStats.totalRuns) || 0;
          const overallScore = (this.careerStats && this.careerStats.totalScore) || 0;
          const overallFlaps = (this.careerStats && this.careerStats.totalFlaps) || 0;
          const overallAvg = overallRuns > 0 ? (overallScore / overallRuns).toFixed(1) : '0.0';
          const overallFlapsPerPipe = overallScore > 0 ? (overallFlaps / overallScore).toFixed(1) : '—';

          const allItems = [...BIRD_SKINS, ...PIPE_SKINS];
          const pokeItems = allItems.filter(i => i.reqMode === 'pokemon');
          const pokeOwnedCount = pokeItems.filter(i => this.isCosmeticUnlocked(i)).length;
          const memeItems = allItems.filter(i => i.reqMode === 'meme');
          const memeOwnedCount = memeItems.filter(i => this.isCosmeticUnlocked(i)).length;

          // Determine Pilot Rank Title
          let rankTitle = '🌱 Rookie Flyer';
          let rankSub = `Reach Score 10+ to advance • All ${BIRD_SKINS.length} Bird Skins share an identical 0.60m competitive hitbox`;
          if (hardBest >= 55 || anyBest >= 95 || totalUnlocked >= 55) {
            rankTitle = '👑 Godlike Grandmaster';
            rankSub = `Pinnacle 3D Flappy Bird Legend • All ${BIRD_SKINS.length} Bird Skins share an identical 0.60m competitive hitbox`;
          } else if (hardBest >= 35 || anyBest >= 65 || totalUnlocked >= 38) {
            rankTitle = '💎 Mythic Sky Ace';
            rankSub = `Master of High-Speed Flight • All ${BIRD_SKINS.length} Bird Skins share an identical 0.60m competitive hitbox`;
          } else if (anyBest >= 30 || totalUnlocked >= 22) {
            rankTitle = '🥇 Gold Aviator';
            rankSub = `Pokémon Trainer & Obstacle Navigator • All ${BIRD_SKINS.length} Bird Skins share an identical 0.60m competitive hitbox`;
          } else if (anyBest >= 15 || totalUnlocked >= 10) {
            rankTitle = '🥈 Silver Glider';
            rankSub = `Building Your 3D Locker • All ${BIRD_SKINS.length} Bird Skins share an identical 0.60m competitive hitbox`;
          } else if (anyBest >= 5 || totalUnlocked >= 4) {
            rankTitle = '🥉 Bronze Wing';
            rankSub = `First Skins Unlocked • All ${BIRD_SKINS.length} Bird Skins share an identical 0.60m competitive hitbox`;
          }

          const sfilter = this.statsSubfilter || 'all';
          const isModeFilter = (sfilter === 'easy' || sfilter === 'medium' || sfilter === 'hard' || sfilter === 'extreme');

          // Always show Pilot Rank & Overall Mastery Hero Banner with 6-KPI Strip
          const hero = document.createElement('div');
          hero.className = 'stats-rank-hero';
          hero.innerHTML = `
            <div class="stats-rank-top">
              <div>
                <div class="stats-rank-title">${rankTitle}</div>
                <div class="stats-rank-sub" style="font-size: 0.74rem; font-weight: 800; margin-top: 2px;">${rankSub}</div>
              </div>
              <div class="stats-rank-badges-wrap">
                <span class="stats-fairness-pill">🎯 0.60m Uniform Hitbox Verified</span>
                <span class="stats-rank-badge">${this.currentUser ? '👤 ' + this.currentUser.username : '👤 Guest Profile'}</span>
              </div>
            </div>
            <div class="stats-master-bar-wrap">
              <div class="stats-master-bar-labels">
                <span>🎨 Total 3D Cosmetic Mastery (${birdsTotal} Birds + ${pipesTotal} Pipes + ${bgsTotal} Backgrounds)</span>
                <span class="stats-header-link">${totalUnlocked} / ${totalCosmetics} Unlocked (${totalPct}%)</span>
              </div>
              <div class="stats-master-bar-track">
                <div class="stats-master-bar-fill" style="width: ${totalPct}%;"></div>
              </div>
            </div>
            <div class="stats-hero-kpi-strip">
              <div class="stats-hero-kpi">
                <small>👑 Peak Score</small>
                <strong>${anyBest} <span class="kpi-unit">PTS</span></strong>
              </div>
              <div class="stats-hero-kpi">
                <small>📈 Career Avg</small>
                <strong>${overallAvg} <span class="kpi-unit">PTS</span></strong>
              </div>
              <div class="stats-hero-kpi">
                <small>🎮 Total Flights</small>
                <strong>${overallRuns}</strong>
              </div>
              <div class="stats-hero-kpi">
                <small>🧱 Pipes Cleared</small>
                <strong>${overallScore}</strong>
              </div>
              <div class="stats-hero-kpi">
                <small>🐦 Birds Owned</small>
                <strong>${unlockedBirds} / ${BIRD_SKINS.length}</strong>
              </div>
              <div class="stats-hero-kpi">
                <small>🏗️ Pipes Owned</small>
                <strong>${unlockedPipes} / ${pipesTotal}</strong>
              </div>
              <div class="stats-hero-kpi">
                <small>🌄 Backgrounds</small>
                <strong>${unlockedBgs} / ${bgsTotal}</strong>
              </div>
            </div>
          `;
          container.appendChild(hero);

          // SECTION 1: PERSONAL BEST RECORDS, PER-GAMEMODE TELEMETRY & CAREER STATS
          if (sfilter === 'all' || sfilter === 'records' || isModeFilter) {
            const recHeader = document.createElement('div');
            recHeader.className = 'stats-block-header';
            recHeader.innerHTML = `<span>🏆 Personal Best Records ${isModeFilter ? '(' + sfilter.toUpperCase() + ')' : 'by Gamemode'}</span><span class="stats-header-link">Click Mode Card to Open Live Leaderboard →</span>`;
            container.appendChild(recHeader);

            const recGrid = document.createElement('div');
            recGrid.className = 'stats-records-grid';

            const countModeMastery = (mKey) => {
              const items = allItems.filter(i => i.reqMode === mKey);
              const owned = items.filter(i => this.isCosmeticUnlocked(i)).length;
              const pct = items.length > 0 ? Math.round((owned / items.length) * 100) : 100;
              return { owned, total: items.length, pct };
            };
            const easyMas = countModeMastery('easy');
            const medMas  = countModeMastery('medium');
            const hardMas = countModeMastery('hard');

            const allModesData = [
              { key: 'easy', cls: 'easy-card', label: '🟢 Easy Mode', score: easyBest, subLeft: `Avg: ${calcAvg(easyM)} pts`, subRight: `${easyM.runs} Flights`, mastery: `${easyMas.owned}/${easyMas.total} Mode Skins (${easyMas.pct}%)`, pct: easyMas.pct },
              { key: 'medium', cls: 'med-card', label: '🟡 Medium Mode', score: medBest, subLeft: `Avg: ${calcAvg(medM)} pts`, subRight: `${medM.runs} Flights`, mastery: `${medMas.owned}/${medMas.total} Mode Skins (${medMas.pct}%)`, pct: medMas.pct },
              { key: 'hard', cls: 'hard-card', label: '🔴 Hard Mode', score: hardBest, subLeft: `Avg: ${calcAvg(hardM)} pts`, subRight: `${hardM.runs} Flights`, mastery: `${hardMas.owned}/${hardMas.total} Mode Skins (${hardMas.pct}%)`, pct: hardMas.pct },
              { key: 'extreme', cls: 'extreme-card', label: '⚡ Extreme Mode', score: extremeBest, subLeft: `Avg: ${calcAvg(extremeM)} pts`, subRight: `${extremeM.runs} Flights`, mastery: this.hasUnlockedExtremeMode && this.hasUnlockedExtremeMode() ? '30-FP • 60 FPS Locked' : 'Req: 100E / 40M / 25H', pct: this.hasUnlockedExtremeMode && this.hasUnlockedExtremeMode() ? 100 : 0 },
              { key: 'any', cls: 'peak-card', label: '👑 Overall Peak', score: anyBest, subLeft: `Avg: ${overallAvg} pts`, subRight: `${overallRuns} Total Runs`, mastery: `${totalUnlocked}/${totalCosmetics} Total Skins (${totalPct}%)`, pct: totalPct }
            ];
            const modesData = isModeFilter
              ? allModesData.filter(m => m.key === sfilter || m.key === 'any')
              : allModesData;

            modesData.forEach(m => {
              const card = document.createElement('div');
              card.className = `stat-mode-card ${m.cls}`;
              card.innerHTML = `
                <div class="stat-mode-top">
                  <span>${m.label}</span>
                  <span>Best Record</span>
                </div>
                <div class="stat-mode-val">${m.score} <small class="stat-pts-unit" style="font-size:0.68rem;">PTS</small></div>
                <div class="stat-mode-sub">
                  <span>${m.subLeft}</span>
                  <strong>${m.subRight}</strong>
                </div>
                <div class="stat-mode-mastery">
                  <div class="stat-mode-mastery-row">
                    <span>🎨 ${m.mastery}</span>
                    <span>Leaderboard →</span>
                  </div>
                  <div class="skin-progress-track" style="height: 5px;">
                    <div class="skin-progress-fill" style="width: ${m.pct}%;"></div>
                  </div>
                </div>
              `;
              card.addEventListener('click', () => {
                const targetDiff = m.key === 'any' ? this.selectedDifficulty : m.key;
                this.setLeaderboardTab(targetDiff);
                if (this.switchRightPanelFn) this.switchRightPanelFn('lb');
              });
              recGrid.appendChild(card);
            });
            container.appendChild(recGrid);

            // PER-GAMEMODE DETAILED TELEMETRY BREAKDOWN (3-Column Grid across full width)
            const modeTeleHeader = document.createElement('div');
            modeTeleHeader.className = 'stats-block-header';
            modeTeleHeader.innerHTML = `<span>📊 Per-Gamemode Telemetry & Flight Physics Breakdown</span><span>${isModeFilter ? sfilter.toUpperCase() : 'Easy • Medium • Hard • Extreme'}</span>`;
            container.appendChild(modeTeleHeader);

            const modeTeleList = document.createElement('div');
            modeTeleList.className = 'mode-telemetry-list' + (isModeFilter ? ' single-mode-grid' : '');

            const allDetailedModes = [
              { key: 'easy', cls: 'easy-tele', title: '🟢 Easy Mode Telemetry', best: easyBest, data: easyM, spec: 'Gap: 4.9m • Base Speed: 8.6m/s • Ramp: +1.2%/pipe' },
              { key: 'medium', cls: 'med-tele', title: '🟡 Medium Mode Telemetry', best: medBest, data: medM, spec: 'Gap: 3.9m • Base Speed: 10.6m/s • Standard Competitive' },
              { key: 'hard', cls: 'hard-tele', title: '🔴 Hard Mode Telemetry', best: hardBest, data: hardM, spec: 'Gap: 3.35m • Base Speed: 12.8m/s • Moving Pipes' },
              { key: 'extreme', cls: 'extreme-tele', title: '⚡ Extreme Mode Telemetry', best: extremeBest, data: extremeM, spec: 'Gap: 2.87m • Speed: 12.0m/s • 60 FPS • 30-FP Exact' }
            ];
            const detailedModes = isModeFilter
              ? allDetailedModes.filter(dm => dm.key === sfilter)
              : allDetailedModes;

            detailedModes.forEach(dm => {
              const tCard = document.createElement('div');
              tCard.className = `mode-telemetry-card ${dm.cls}`;
              tCard.innerHTML = `
                <div class="mode-tele-header">
                  <div>
                    <span class="mode-tele-title">${dm.title}</span>
                    <div class="mode-tele-spec">${dm.spec}</div>
                  </div>
                  <span class="mode-tele-badge">Last: ${dm.data.lastScore} PTS</span>
                </div>
                <div class="mode-tele-metrics">
                  <div class="mode-tele-pill">
                    <small>🏆 Best Score</small>
                    <strong>${dm.best}</strong>
                  </div>
                  <div class="mode-tele-pill">
                    <small>📈 Avg Score</small>
                    <strong>${calcAvg(dm.data)}</strong>
                  </div>
                  <div class="mode-tele-pill">
                    <small>🎮 Flights</small>
                    <strong>${dm.data.runs}</strong>
                  </div>
                  <div class="mode-tele-pill">
                    <small>🧱 Pipes Passed</small>
                    <strong>${dm.data.totalScore}</strong>
                  </div>
                  <div class="mode-tele-pill">
                    <small>🪶 Total Flaps</small>
                    <strong>${dm.data.totalFlaps}</strong>
                  </div>
                  <div class="mode-tele-pill">
                    <small>⚡ Flaps / Pipe</small>
                    <strong>${calcFlapsPerPipe(dm.data)}</strong>
                  </div>
                </div>
              `;
              modeTeleList.appendChild(tCard);
            });
            container.appendChild(modeTeleList);

            // Lifetime Career Flight Telemetry (6-Column Strip)
            const careerHeader = document.createElement('div');
            careerHeader.className = 'stats-block-header';
            careerHeader.innerHTML = `<span>✈️ All-Mode Lifetime Career & Quest Totals</span><span>Last Flight: ${this.careerStats.lastScore} pts (${this.careerStats.lastMode.toUpperCase()})</span>`;
            container.appendChild(careerHeader);

            const careerGrid = document.createElement('div');
            careerGrid.className = 'stats-career-grid';
            careerGrid.innerHTML = `
              <div class="career-mini-card">
                <small>🎮 Total Flights</small>
                <strong>${overallRuns}</strong>
              </div>
              <div class="career-mini-card">
                <small>🧱 Total Pipes</small>
                <strong>${overallScore}</strong>
              </div>
              <div class="career-mini-card">
                <small>🪶 Total Flaps</small>
                <strong>${overallFlaps}</strong>
              </div>
              <div class="career-mini-card">
                <small>📈 Career Avg</small>
                <strong>${overallAvg}</strong>
              </div>
              <div class="career-mini-card">
                <small>⚡ Flaps / Pipe</small>
                <strong>${overallFlapsPerPipe}</strong>
              </div>
              <div class="career-mini-card">
                <small>🔴/😂 Quests Done</small>
                <strong>${pokeOwnedCount + memeOwnedCount} / ${pokeItems.length + memeItems.length}</strong>
              </div>
            `;
            container.appendChild(careerGrid);
          }

          // SECTION 2: INTERACTIVE COLLECTION & MODE MASTERY BREAKDOWN (4x2 Grid)
          if (sfilter === 'all' || sfilter === 'collection' || isModeFilter) {
            const colHeader = document.createElement('div');
            colHeader.className = 'stats-block-header';
            colHeader.innerHTML = `<span>🎨 3D Cosmetic Collection Breakdown</span><span class="stats-header-link">Click Any Category Card to Open Locker →</span>`;
            container.appendChild(colHeader);

            const countHelper = (arr, pred) => {
              const filtered = arr.filter(pred);
              const owned = filtered.filter(i => this.isCosmeticUnlocked(i)).length;
              return { owned, total: filtered.length, pct: filtered.length ? Math.round((owned / filtered.length) * 100) : 100 };
            };

            const bgList = (typeof BACKGROUND_SKINS !== 'undefined' && Array.isArray(BACKGROUND_SKINS)) ? BACKGROUND_SKINS : [];
            const fullAllItems = [...allItems, ...bgList];
            const totalStat = countHelper(fullAllItems, () => true);
            const birdStat = countHelper(BIRD_SKINS, () => true);
            const pipeStat = countHelper(PIPE_SKINS, () => true);
            const bgStat = countHelper(bgList, () => true);
            const lbStat = countHelper(BIRD_SKINS, i => i.reqMode === 'leaderboard');
            const pokeStat = countHelper(allItems, i => i.reqMode === 'pokemon');
            const memeStat = countHelper(allItems, i => i.reqMode === 'meme');
            const easyStat = countHelper(allItems, i => i.reqMode === 'easy');
            const medStat  = countHelper(allItems, i => i.reqMode === 'medium');
            const hardStat = countHelper(allItems, i => i.reqMode === 'hard');

            const categories = [
              { title: '✨ All 3D Cosmetics', stat: totalStat, sub: 'Birds + Pipes + BGs', action: () => this.openLockerWithFilter('birds', 'all') },
              { title: '🐦 3D Bird Skins', stat: birdStat, sub: '0.60m Uniform Hitbox', action: () => this.openLockerWithFilter('birds', 'all') },
              { title: '🏗️ 3D Pipe Skins', stat: pipeStat, sub: '1.05m Uniform Shaft', action: () => this.openLockerWithFilter('pipes', 'all') },
              { title: '🌄 Backgrounds', stat: bgStat, sub: 'Case Drops & Custom', action: () => this.openLockerWithFilter('bg', 'all') },
              { title: '🏆 Leaderboard Skins', stat: lbStat, sub: 'Top 3 Rewards (36)', action: () => this.openLockerWithFilter('birds', 'leaderboard') },
              { title: '🔴 Pokémon Quests', stat: pokeStat, sub: '17 Birds + 8 Pipes', action: () => this.openLockerWithFilter('birds', 'pokemon') },
              { title: '😂 Meme Quests', stat: memeStat, sub: '16 Viral Challenges', action: () => this.openLockerWithFilter('birds', 'meme') },
              { title: '🟢 Easy Exclusives', stat: easyStat, sub: 'Score Milestones', action: () => this.openLockerWithFilter('birds', 'easy') },
              { title: '🟡 Medium Exclusives', stat: medStat, sub: 'Competitive Tiers', action: () => this.openLockerWithFilter('birds', 'medium') },
              { title: '🔴 Hard Exclusives', stat: hardStat, sub: 'Grandmaster Tiers', action: () => this.openLockerWithFilter('birds', 'hard') }
            ];

            const colGrid = document.createElement('div');
            colGrid.className = 'stats-collection-grid';

            categories.forEach(cat => {
              const cCard = document.createElement('div');
              cCard.className = 'collection-cat-card';
              cCard.innerHTML = `
                <div class="collection-cat-top">
                  <span>${cat.title}</span>
                  <span class="collection-cat-count">${cat.stat.owned}/${cat.stat.total}</span>
                </div>
                <div class="skin-progress-track">
                  <div class="skin-progress-fill" style="width: ${cat.stat.pct}%;"></div>
                </div>
                <div class="collection-cat-sub" style="font-size: 0.66rem; font-weight: 800; display: flex; justify-content: space-between;">
                  <span>${cat.stat.pct}% • ${cat.sub}</span>
                  <span class="stats-header-link">Open →</span>
                </div>
              `;
              cCard.addEventListener('click', cat.action);
              colGrid.appendChild(cCard);
            });
            container.appendChild(colGrid);
          }

          // SECTION 3: NEXT CLOSEST UNLOCKS ROADMAP (2-Column Grid with 1-Click 3D Preview)
          if (sfilter === 'all' || sfilter === 'roadmap' || isModeFilter) {
            const roadHeader = document.createElement('div');
            roadHeader.className = 'stats-block-header';
            roadHeader.innerHTML = `<span>🎯 Closest Next Unlocks Roadmap</span><span class="stats-header-link">Click Any Item to Inspect in 3D Locker →</span>`;
            container.appendChild(roadHeader);

            const lockedAll = [
              ...BIRD_SKINS.filter(s => !this.isCosmeticUnlocked(s) && (!isModeFilter || s.reqMode === sfilter || (s.reqMode === 'leaderboard' && s.lbMode === sfilter) || s.reqMode === 'any' || s.reqMode === 'pokemon')).map(s => ({ item: s, isPipe: false })),
              ...PIPE_SKINS.filter(p => !this.isCosmeticUnlocked(p) && (!isModeFilter || p.reqMode === sfilter || p.reqMode === 'any' || p.reqMode === 'pokemon')).map(p => ({ item: p, isPipe: true }))
            ];

            lockedAll.sort((a, b) => {
              const pA = this.getCosmeticProgress(a.item);
              const pB = this.getCosmeticProgress(b.item);
              return (pB.percent - pA.percent) || ((pA.target - pA.current) - (pB.target - pB.current));
            });

            const roadList = document.createElement('div');
            roadList.className = 'stats-roadmap-list';

            if (lockedAll.length === 0) {
              roadList.innerHTML = `<div class="lb-empty" style="grid-column: 1 / -1;">🎉 Incredible! You have unlocked all ${BIRD_SKINS.length + PIPE_SKINS.length} Bird & Pipe Cosmetics!</div>`;
            } else {
              lockedAll.slice(0, 8).forEach(({ item, isPipe }) => {
                const prog = this.getCosmeticProgress(item);
                const ptsLeft = Math.max(1, prog.target - prog.current);
                const isQuest = item.reqMode === 'meme' || item.reqMode === 'pokemon';
                const isLb = item.reqMode === 'leaderboard';
                const reqLabelText = isLb
                  ? (prog.pendingPeriodLabel || `${item.reqText}${prog.currentRank ? ` • Current Rank: #${prog.currentRank}` : ''}`)
                  : `${item.reqText} • ${isQuest ? `Progress: ${prog.current}/${prog.target} (${prog.percent}%)` : `Need ${ptsLeft} more pts (${prog.current}/${prog.target})`}`;
                const row = document.createElement('div');
                row.className = 'roadmap-row';
                row.innerHTML = `
                  <div class="skin-swatch ${isPipe ? 'pipe-swatch' : ''}" style="width:42px; height:42px; font-size:1.15rem; background:${isPipe ? item.colors[0] : '#' + item.body.toString(16).padStart(6, '0')};">
                    ${item.emoji}
                  </div>
                  <div class="skin-info">
                    <div class="skin-header-row">
                      <span class="skin-name" style="font-size:0.86rem;">${item.name}</span>
                      <span class="rarity-tag rarity-${item.rarity}">${item.rarity}</span>
                      <span class="req-badge-inline">${isPipe ? '🏗️ Pipe' : '🐦 Bird'}</span>
                    </div>
                    <div class="skin-progress-row">
                      <div class="skin-progress-track">
                        <div class="skin-progress-fill" style="width:${prog.percent}%;"></div>
                      </div>
                      <span class="skin-req">${reqLabelText}</span>
                    </div>
                  </div>
                  <button type="button" class="skin-cta-btn preview-btn">👁️ 3D View</button>
                `;
                row.addEventListener('click', () => {
                  if (isPipe) {
                    this.previewPipeSkinId = item.id;
                    this.applyPipeSkinVisualsOnly(item);
                    this.updatePreviewBanner();
                    if (this.switchRightPanelFn) this.switchRightPanelFn('pipes');
                  } else {
                    this.previewSkinId = item.id;
                    this.applySkinVisualsOnly(item);
                    this.updatePreviewBanner();
                    if (this.switchRightPanelFn) this.switchRightPanelFn('birds');
                  }
                });
                roadList.appendChild(row);
              });
            }
            container.appendChild(roadList);
          }
        }

        openLockerWithFilter(panelMode, filterKey) {
          if (panelMode === 'birds') {
            this.birdLockerFilter = filterKey;
            document.querySelectorAll('#bird-filter-bar .locker-filter-btn').forEach(b => {
              b.classList.toggle('active', b.getAttribute('data-filter') === filterKey);
            });
            if (this.switchRightPanelFn) this.switchRightPanelFn('birds');
          } else if (panelMode === 'bg') {
            this.bgLockerFilter = filterKey;
            document.querySelectorAll('#bg-filter-bar .locker-filter-btn').forEach(b => {
              b.classList.toggle('active', b.getAttribute('data-filter') === filterKey);
            });
            if (this.switchRightPanelFn) this.switchRightPanelFn('bg');
          } else {
            this.pipeLockerFilter = filterKey;
            document.querySelectorAll('#pipe-filter-bar .locker-filter-btn').forEach(b => {
              b.classList.toggle('active', b.getAttribute('data-filter') === filterKey);
            });
            if (this.switchRightPanelFn) this.switchRightPanelFn('pipes');
          }
        }

        updatePreviewBanner() {
          const banner = document.getElementById('preview-banner');
          const bannerText = document.getElementById('preview-banner-text');
          if (!banner || !bannerText) return;

          const previewBird = this.previewSkinId && BIRD_SKINS.find(s => s.id === this.previewSkinId);
          const previewPipe = this.previewPipeSkinId && PIPE_SKINS.find(p => p.id === this.previewPipeSkinId);
          const previewBg = this.previewBgSkinId && typeof BACKGROUND_SKINS !== 'undefined' && BACKGROUND_SKINS.find(b => b.id === this.previewBgSkinId);

          if (previewBird) {
            banner.classList.add('visible');
            bannerText.textContent = `👁️ 3D Preview: ${previewBird.emoji} ${previewBird.name} (${previewBird.reqText})`;
          } else if (previewPipe) {
            banner.classList.add('visible');
            bannerText.textContent = `👁️ 3D Preview: ${previewPipe.emoji} ${previewPipe.name} (${previewPipe.reqText})`;
          } else if (previewBg) {
            banner.classList.add('visible');
            bannerText.textContent = `👁️ 3D Preview: ${previewBg.emoji} ${previewBg.name} (${previewBg.reqText})`;
          } else {
            banner.classList.remove('visible');
          }
        }

        renderSpotlightBox(elId, item, mode = false) {
          const spotEl = document.getElementById(elId);
          if (!spotEl || !item) return;

          const isBg = mode === 'bg' || item.kind === 'bg';
          const isPipe = !isBg && Boolean(mode);
          const unlocked = this.isCosmeticUnlocked(item);
          const equipped = isBg
            ? ((this.selectedBackgroundId || 'bg_classic') === item.id)
            : (isPipe ? (this.selectedPipeSkinId === item.id) : (this.selectedSkinId === item.id));
          const prog = this.getCosmeticProgress(item);

          spotEl.className = 'skin-spotlight ' + (unlocked ? 'owned-spot' : 'locked-spot');

          const modeBadgeHtml = item.reqMode === 'easy'
            ? `<span class="mode-tag mode-easy">🟢 EASY ONLY</span>`
            : (item.reqMode === 'medium'
              ? `<span class="mode-tag mode-medium">🟡 MEDIUM ONLY</span>`
              : (item.reqMode === 'hard'
                ? `<span class="mode-tag mode-hard">🔴 HARD ONLY</span>`
                : (item.reqMode === 'pokemon'
                  ? `<span class="mode-tag mode-pokemon">🔴 POKÉMON QUEST</span>`
                  : (item.reqMode === 'meme'
                    ? `<span class="mode-tag mode-meme">😂 MEME QUEST</span>`
                    : (item.reqMode === 'leaderboard'
                      ? `<span class="mode-tag mode-leaderboard">🏆 ${String(item.lbTimeframe || 'ALL').toUpperCase()} #${item.lbRank || 1}</span>`
                      : (item.reqMode === 'case'
                        ? `<span class="mode-tag mode-pokemon">${item.dropPct <= 0.1 ? '🎬 0.1% JACKPOT' : (item.id === 'bg_custom_image' ? '🖼️ 1% RARE DROP' : (item.dropPct <= 1 ? '🎨 1% RARE DROP' : '📦 CASE DROP'))}</span>`
                        : ''))))));

          const unitLabel = item.reqMode === 'case'
            ? 'UNLOCKED'
            : (item.reqMode === 'leaderboard'
              ? 'RANKED'
              : ((item.reqMode === 'meme' || item.reqMode === 'pokemon') ? 'PROGRESS' : 'PTS'));
          const statusHtml = equipped
            ? `<span class="ownership-pill equipped">⚡ EQUIPPED & OWNED</span>`
            : (unlocked
              ? `<span class="ownership-pill owned">✅ OWNED IN LOCKER</span>`
              : `<span class="ownership-pill locked">🔒 NOT OWNED (${prog.current}/${prog.target} ${unitLabel})</span>`);

          const canvasId = isBg ? 'bg-spotlight-canvas' : (isPipe ? 'pipe-spotlight-canvas' : 'bird-spotlight-canvas');
          const hitboxBadgeHtml = isBg
            ? `<span class="hitbox-fairness-tag">🌄 Full 3D Skybox Backdrop</span>`
            : (isPipe
              ? `<span class="hitbox-fairness-tag" title="Every pipe skin uses the exact same 1.05m shaft / 1.24m cap collision bounds">🎯 1.05m Uniform Hitbox</span>`
              : `<span class="hitbox-fairness-tag" title="Every bird & Pokémon skin uses the exact same 0.60m spherical hitbox">🎯 0.60m Uniform Hitbox</span>`);

          const isAvatar = !isPipe && !isBg && ((this.avatarSkinId || (this.currentUser && this.currentUser.avatarSkinId) || this.selectedSkinId || 'classic') === item.id);
          const avatarBtnHtml = (!isPipe && !isBg)
            ? `<button type="button" class="btn-spotlight-avatar ${isAvatar ? 'is-active' : ''}" id="btn-spotlight-set-avatar" title="Set ${item.name} preview as your profile picture">🖼️ ${isAvatar ? 'Current Profile Picture ✓' : 'Set as Profile Picture'}</button>`
            : '';

          const isCustomMediaBg = isBg && (item.id === 'bg_custom_draw' || item.id === 'bg_custom_image' || item.id === 'bg_custom_video');
          const hideSceneryOn = Boolean(this.settings && this.settings.hideCustomBgScenery);
          const sceneryToggleBtnHtml = isCustomMediaBg
            ? `<button type="button" class="bg-scenery-toggle-btn ${hideSceneryOn ? 'active' : ''}" id="btn-bg-toggle-clean-scenery" aria-pressed="${hideSceneryOn ? 'true' : 'false'}" title="Remove 3D clouds, sun, hills, and terrain so you can see 100% of your custom background">${hideSceneryOn ? '✨ Clouds & Terrain: HIDDEN' : '☁️🏔️ Hide Clouds & Terrain: OFF'}</button>`
            : '';

          let customMediaHtml = '';
          if (isBg && item.id === 'bg_custom_draw') {
            if (unlocked && this.authToken && this.currentUser) {
              const hasDraw = Boolean(this.currentUser.customBackgroundDrawing || this._localCustomDrawingDataUrl);
              const drawSrc = this.currentUser.customBackgroundDrawing || this._localCustomDrawingDataUrl || '';
              const thumbHtml = hasDraw
                ? `<img class="bg-frame-thumb" style="width:58px;height:34px;object-fit:cover;" src="${drawSrc}" alt="Custom Drawing" />`
                : '';
              customMediaHtml = `
                <div class="bg-upload-panel">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <button type="button" class="bg-upload-btn" id="btn-bg-draw-studio-open">
                      🎨 ${hasDraw ? 'Edit Your Drawn Background' : 'Open Drawing Studio'}
                    </button>
                    ${sceneryToggleBtnHtml}
                  </div>
                  <span class="bg-upload-status" id="bg-draw-status-text">
                    ${hasDraw ? '✅ Custom Drawing Saved & Ready' : 'Paint with Brush, Neon Glow, Spray, Fill, Shapes & Symmetry!'}
                  </span>
                  ${thumbHtml}
                </div>
              `;
            } else {
              customMediaHtml = `
                <div class="bg-upload-panel">
                  <span class="bg-upload-status">🔒 ${unlocked ? 'Log in to paint and save your custom 3D background.' : 'Unlock in the 250 🪙 Case (1.0%) or 500 🪙 Case (2.5%) in Duel Coins Shop!'}</span>
                  ${sceneryToggleBtnHtml}
                </div>
              `;
            }
          } else if (isBg && (item.id === 'bg_custom_image' || item.id === 'bg_custom_video')) {
            const isVideo = item.id === 'bg_custom_video';
            if (unlocked && this.authToken && this.currentUser) {
              const hasImg = Boolean(this.currentUser.customBackgroundImage);
              const vidObj = this.currentUser.customBackgroundVideo;
              const hasRealVideo = Boolean(vidObj && vidObj.videoDataUrl);
              const frames = (vidObj && Array.isArray(vidObj.frames)) ? vidObj.frames : [];
              const clipSec = hasRealVideo
                ? Number(vidObj.clipDurationSec || ((Number(vidObj.endSec) || 0) - (Number(vidObj.startSec) || 0)) || 0).toFixed(1)
                : '';
              const dimText = (hasRealVideo && vidObj.width && vidObj.height) ? ` · ${vidObj.width}×${vidObj.height}` : '';
              const thumbsHtml = isVideo
                ? (hasRealVideo && vidObj.poster
                  ? `<img class="bg-frame-thumb" style="width:58px;height:34px;object-fit:cover;" src="${vidObj.poster}" alt="HD Video Thumbnail" />`
                  : (frames.length > 0
                    ? `<div class="bg-video-frames-strip">${frames.slice(0, 12).map((src, i) => `<img class="bg-frame-thumb" src="${src}" alt="Frame ${i + 1}" />`).join('')}</div>`
                    : ''))
                : (hasImg ? `<img class="bg-frame-thumb" style="width:58px;height:34px;object-fit:cover;" src="${this.currentUser.customBackgroundImage}" alt="Uploaded Picture" />` : '');
              customMediaHtml = `
                <div class="bg-upload-panel">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <button type="button" class="bg-upload-btn" id="btn-bg-upload-trigger">
                      ${isVideo ? '🎬 Upload & Trim HD Video (Max 30s)' : '🖼️ Upload HD Picture (1080p)'}
                    </button>
                    <input type="file" id="input-bg-upload-file" accept="${isVideo ? 'video/*' : 'image/*'}" style="display:none;" />
                    ${sceneryToggleBtnHtml}
                  </div>
                  <span class="bg-upload-status" id="bg-upload-status-text">
                    ${isVideo
                      ? (hasRealVideo
                        ? `✅ HD Video Loop Ready (${clipSec}s${dimText})`
                        : (frames.length > 0 ? `✅ ${frames.length}-Frame Loop Ready (Re-upload for HD up to 30s!)` : 'Pick MP4/WebM — trim any part up to 30s in crisp HD!'))
                      : (hasImg ? '✅ Full HD Custom Picture Ready' : 'Pick PNG/JPG/WebP — saved in crisp Full HD (up to 1080p)')}
                  </span>
                  ${thumbsHtml}
                </div>
              `;
            } else {
              customMediaHtml = `
                <div class="bg-upload-panel">
                  <span class="bg-upload-status">🔒 ${unlocked ? 'Log in to upload your custom background media.' : `Unlock via the 1000 🪙 Case (${isVideo ? '0.1%' : '1.0%'}) in Duel Coins Shop to upload!`}</span>
                  ${sceneryToggleBtnHtml}
                </div>
              `;
            }
          }

          spotEl.innerHTML = `
            <div class="spotlight-3d-wrap">
              <canvas class="spotlight-3d-canvas" id="${canvasId}" width="160" height="160"></canvas>
              <span class="spotlight-3d-tag">LIVE 3D</span>
            </div>
            <div class="spotlight-body">
              <div class="spotlight-top">
                <span class="spotlight-title">${item.emoji} ${item.name}</span>
                <div class="spotlight-badges">
                  <span class="rarity-tag rarity-${item.rarity}">${item.rarity}</span>
                  ${hitboxBadgeHtml}
                  ${modeBadgeHtml}
                  ${statusHtml}
                </div>
              </div>
              <div class="spotlight-desc">${item.desc} • <strong class="spotlight-req-strong">${unlocked ? 'Unlocked (' + item.reqText + ')' : 'Requirement: ' + item.reqText}</strong></div>
              ${avatarBtnHtml ? `<div class="spotlight-avatar-row" style="margin-top: 10px; display: flex; align-items: center; gap: 8px;">${avatarBtnHtml}</div>` : ''}
              ${customMediaHtml}
            </div>
          `;

          if (!isPipe && !isBg) {
            this.activeBirdSpotlightSkin = item;
            const setAvatarBtn = spotEl.querySelector('#btn-spotlight-set-avatar');
            if (setAvatarBtn) {
              setAvatarBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.setProfileAvatar(item.id);
              });
            }
          }
          if (isBg) {
            const drawOpenBtn = spotEl.querySelector('#btn-bg-draw-studio-open');
            if (drawOpenBtn) {
              drawOpenBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (typeof this.openBackgroundDrawStudio === 'function') {
                  this.openBackgroundDrawStudio();
                }
              });
            }
            const upBtn = spotEl.querySelector('#btn-bg-upload-trigger');
            const upInput = spotEl.querySelector('#input-bg-upload-file');
            if (upBtn && upInput) {
              upBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                upInput.value = '';
                upInput.click();
              });
              upInput.addEventListener('change', (e) => {
                const file = e.target.files && e.target.files[0];
                if (file) {
                  this.uploadCustomBackgroundMedia(item.id === 'bg_custom_video' ? 'video' : 'image', file);
                }
              });
            }
            const cleanSceneryBtn = spotEl.querySelector('#btn-bg-toggle-clean-scenery');
            if (cleanSceneryBtn) {
              cleanSceneryBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const nextVal = !Boolean(this.settings && this.settings.hideCustomBgScenery);
                if (typeof this.setHideCustomBgScenery === 'function') {
                  this.setHideCustomBgScenery(nextVal, true);
                }
              });
            }
          }
        }

        buildCosmeticCard(item, mode = false) {
          const isBg = mode === 'bg' || item.kind === 'bg';
          const isPipe = !isBg && Boolean(mode);
          const unlocked = this.isCosmeticUnlocked(item);
          const equipped = isBg
            ? ((this.selectedBackgroundId || 'bg_classic') === item.id)
            : (isPipe ? (this.selectedPipeSkinId === item.id) : (this.selectedSkinId === item.id));
          const previewing = isBg
            ? (this.previewBgSkinId === item.id)
            : (isPipe ? (this.previewPipeSkinId === item.id) : (this.previewSkinId === item.id));
          const prog = this.getCosmeticProgress(item);
          const isAdminLocked = Boolean(this.currentUser && Array.isArray(this.currentUser.adminLockedSkins) && this.currentUser.adminLockedSkins.includes(item.id));
          const isGranted = Boolean(this.currentUser && Array.isArray(this.currentUser.grantedSkins) && this.currentUser.grantedSkins.includes(item.id));

          const tierClass = item.rarity === 'POKEMON'
            ? ' tier-pokemon'
            : (item.rarity === 'MEME'
              ? ' tier-meme'
              : (item.rarity === 'GODLIKE'
                ? ' tier-godlike'
                : (item.rarity === 'MYTHIC' ? ' tier-mythic' : (item.rarity === 'LEGENDARY' || item.rarity === 'EPIC' ? ' tier-epic' : ''))));

          const card = document.createElement('div');
          card.className = 'skin-card' +
            tierClass +
            (unlocked ? ' owned-card' : ' locked') +
            (equipped ? ' equipped' : '') +
            (previewing ? ' previewing' : '');

          const swatch = document.createElement('div');
          swatch.className = 'skin-swatch' + (isPipe ? ' pipe-swatch' : '');
          if (isBg) {
            const c = item.colors || ['#3898d8', '#7dd3fc', '#1e1136'];
            swatch.style.background = item.pattern === 'solid'
              ? c[0]
              : `linear-gradient(135deg, ${c[0]} 0%, ${c[1] || c[0]} 55%, ${c[2] || c[1] || c[0]} 100%)`;
          } else if (isPipe) {
            swatch.style.background = `linear-gradient(90deg, ${item.colors[0]} 0%, ${item.colors[2]} 45%, ${item.colors[1]} 100%)`;
          } else {
            const hexBody = '#' + item.body.toString(16).padStart(6, '0');
            const hexWing = '#' + item.wing.toString(16).padStart(6, '0');
            swatch.style.background = `linear-gradient(135deg, ${hexBody} 55%, ${hexWing} 100%)`;
          }
          swatch.textContent = item.emoji;

          const badge = document.createElement('span');
          badge.className = 'swatch-badge' + (unlocked ? ' owned-check' : '');
          badge.textContent = unlocked ? '✓' : '🔒';
          swatch.appendChild(badge);

          const info = document.createElement('div');
          info.className = 'skin-info';

          // 1. Skin Title Row (Clean, dedicated row for name and rarity without clutter)
          const titleRow = document.createElement('div');
          titleRow.className = 'skin-title-row';

          const nameEl = document.createElement('span');
          nameEl.className = 'skin-name';
          nameEl.textContent = item.name;
          nameEl.title = item.name;

          // Responsive font scaling for long Pokemon and Meme names to prevent clipping
          if (item.name.length > 24) {
            nameEl.style.fontSize = '0.68rem';
            nameEl.style.letterSpacing = '-0.3px';
            nameEl.style.lineHeight = '1.12';
          } else if (item.name.length > 20) {
            nameEl.style.fontSize = '0.72rem';
            nameEl.style.letterSpacing = '-0.2px';
            nameEl.style.lineHeight = '1.15';
          } else if (item.name.length > 14) {
            nameEl.style.fontSize = '0.78rem';
            nameEl.style.lineHeight = '1.18';
          } else {
            nameEl.style.fontSize = '0.84rem';
            nameEl.style.lineHeight = '1.2';
          }

          const rarityEl = document.createElement('span');
          rarityEl.className = `rarity-tag rarity-${item.rarity}`;
          rarityEl.textContent = item.rarity;

          titleRow.append(nameEl, rarityEl);

          // 2. Meta Badges Row (Ownership status & Mode/Quest badge)
          const metaRow = document.createElement('div');
          metaRow.className = 'skin-meta-badges';

          const ownerTag = document.createElement('span');
          if (isAdminLocked) {
            ownerTag.className = 'ownership-pill locked-admin';
            ownerTag.textContent = '🔒 ADMIN LOCKED';
          } else if (equipped) {
            ownerTag.className = 'ownership-pill equipped';
            ownerTag.textContent = '⚡ EQUIPPED';
          } else if (isGranted) {
            ownerTag.className = 'ownership-pill granted';
            ownerTag.textContent = '🎁 GRANTED';
          } else if (unlocked && this.hasActivePirateToken() && typeof this.isCosmeticUnlockedWithoutPiratePass === 'function' && !this.isCosmeticUnlockedWithoutPiratePass(item)) {
            ownerTag.className = 'ownership-pill pirate-pass';
            ownerTag.textContent = '🏴‍☠️ PIRATE PASS';
          } else if (unlocked) {
            ownerTag.className = 'ownership-pill owned';
            ownerTag.textContent = '✅ OWNED';
          } else {
            ownerTag.className = 'ownership-pill locked';
            ownerTag.textContent = '🔒 LOCKED';
          }
          metaRow.appendChild(ownerTag);

          if (item.reqMode === 'case') {
            const caseTag = document.createElement('span');
            caseTag.className = `mode-tag ${item.dropPct <= 1 ? 'mode-meme' : 'mode-pokemon'}`;
            caseTag.textContent = item.id === 'bg_custom_draw'
              ? '🎨 1%/2.5% DRAW'
              : (item.dropPct <= 0.1
                ? '🎬 0.1% JACKPOT'
                : (item.dropPct <= 1
                  ? '🖼️ 1% RARE'
                  : (item.caseId === 'case_basic' ? '🎨 250 CASE' : (item.caseId === 'case_pattern' ? '🧩 500 CASE' : '🌌 1000 CASE'))));
            metaRow.appendChild(caseTag);
          } else if (item.reqMode === 'leaderboard') {
            const lbTag = document.createElement('span');
            lbTag.className = 'mode-tag mode-leaderboard';
            const tfShort = item.lbTimeframe === 'daily' ? 'DAILY' : (item.lbTimeframe === 'weekly' ? 'WEEKLY' : 'ALL-TIME');
            const mShort = String(item.lbMode || 'MED').toUpperCase();
            lbTag.textContent = `🏆 ${tfShort} ${mShort} #${item.lbRank || 1}`;
            metaRow.appendChild(lbTag);
          } else if (item.reqMode === 'easy' || item.reqMode === 'medium' || item.reqMode === 'hard' || item.reqMode === 'pokemon' || item.reqMode === 'meme') {
            const modeTag = document.createElement('span');
            modeTag.className = `mode-tag mode-${item.reqMode}`;
            modeTag.textContent = item.reqMode === 'easy'
              ? '🟢 EASY'
              : (item.reqMode === 'medium'
                ? '🟡 MEDIUM'
                : (item.reqMode === 'hard'
                  ? '🔴 HARD'
                  : (item.reqMode === 'pokemon' ? '🔴 POKÉMON' : '😂 MEME')));
            metaRow.appendChild(modeTag);
          }

          // 3. Compact Description
          const descEl = document.createElement('div');
          descEl.className = 'skin-desc';
          descEl.textContent = item.desc;
          descEl.title = item.desc;

          info.append(titleRow, metaRow, descEl);

          // 4. Progress row (only if not unlocked)
          if (!unlocked) {
            const progRow = document.createElement('div');
            progRow.className = 'skin-progress-row';

            const track = document.createElement('div');
            track.className = 'skin-progress-track';
            const fill = document.createElement('div');
            fill.className = 'skin-progress-fill';
            fill.style.width = isAdminLocked ? '0%' : `${prog.percent}%`;
            track.appendChild(fill);

            const reqEl = document.createElement('span');
            reqEl.className = 'skin-req';
            reqEl.textContent = isAdminLocked
              ? '🔒 Locked by Admin MeDonut (Stays locked)'
              : (item.reqMode === 'case'
                ? `Unlock via ${item.reqText}`
                : (item.reqMode === 'leaderboard'
                  ? (prog.pendingPeriodLabel
                    ? `⏳ ${prog.pendingPeriodLabel}`
                    : `${item.reqText}${prog.currentRank ? ` • Current Rank: #${prog.currentRank}` : ''}`)
                  : `${item.reqText} • ${prog.current}/${prog.target} (${prog.percent}%)`));
            reqEl.title = reqEl.textContent;

            progRow.append(track, reqEl);
            info.appendChild(progRow);
          }

          const actionCol = document.createElement('div');
          actionCol.className = 'skin-action-col';

          const ctaBtn = document.createElement('button');
          ctaBtn.type = 'button';
          if (equipped) {
            ctaBtn.className = 'skin-cta-btn equipped-btn';
            ctaBtn.textContent = 'Equipped ✓';
          } else if (unlocked) {
            ctaBtn.className = 'skin-cta-btn equip-btn';
            ctaBtn.textContent = 'Equip';
          } else if (previewing) {
            ctaBtn.className = 'skin-cta-btn previewing-btn';
            ctaBtn.textContent = '👁️ Viewing';
          } else {
            ctaBtn.className = 'skin-cta-btn preview-btn';
            ctaBtn.textContent = '👁️ Preview';
          }
          actionCol.appendChild(ctaBtn);

          card.append(swatch, info, actionCol);

          card.addEventListener('click', () => {
            if (isBg) {
              if (unlocked) {
                this.previewBgSkinId = null;
                this.applyBackgroundSkin(item.id, true);
              } else {
                this.previewBgSkinId = item.id;
                if (typeof this.applyBackgroundVisualsOnly === 'function') {
                  this.applyBackgroundVisualsOnly(item);
                }
                this.showLockerToast(`🔒 "${item.name}" is locked (${item.reqText || 'Open Cases in Duels Shop'}) — showing 3D preview`, false);
              }
              this.updatePreviewBanner();
              this.renderBgSkinsGrid();
            } else if (isPipe) {
              if (unlocked) {
                this.previewPipeSkinId = null;
                this.applyPipeSkin(item.id, true);
              } else {
                this.previewPipeSkinId = item.id;
                this.applyPipeSkinVisualsOnly(item);
                this.showLockerToast(`🔒 "${item.name}" is locked (${item.reqText || 'Unlock to equip'}) — showing 3D preview`, false);
              }
              this.updatePreviewBanner();
              this.renderPipeSkinsGrid();
            } else {
              if (unlocked) {
                this.previewSkinId = null;
                this.applySkin(item.id, true);
              } else {
                this.previewSkinId = item.id;
                this.applySkinVisualsOnly(item);
                this.showLockerToast(`🔒 "${item.name}" is locked (${item.reqText || 'Unlock to equip'}) — showing 3D preview`, false);
              }
              this.updatePreviewBanner();
              this.renderBirdSkinsGrid();
            }
          });

          return card;
        }

        restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll) {
          if (!gridEl) return;
          gridEl.scrollTop = prevScrollTop;
          if (viewSkinsEl && prevViewScroll) viewSkinsEl.scrollTop = prevViewScroll;
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              gridEl.scrollTop = prevScrollTop;
              if (viewSkinsEl && prevViewScroll) viewSkinsEl.scrollTop = prevViewScroll;
            });
          }
        }

        sortCosmetics(list, sortOrder = 'default') {
          const items = [...list];
          if (!sortOrder || sortOrder === 'default') {
            return items;
          }

          const rarityWeights = {
            GODLIKE: 8,
            MYTHIC: 7,
            LEGENDARY: 6,
            POKEMON: 5,
            MEME: 4.5,
            TROLL: 4.5,
            EPIC: 4,
            RARE: 3,
            UNCOMMON: 2,
            COMMON: 1
          };

          if (sortOrder === 'score_asc') {
            return items.sort((a, b) => (a.reqScore || 0) - (b.reqScore || 0) || a.name.localeCompare(b.name));
          }
          if (sortOrder === 'score_desc') {
            return items.sort((a, b) => (b.reqScore || 0) - (a.reqScore || 0) || a.name.localeCompare(b.name));
          }
          if (sortOrder === 'rarity') {
            return items.sort((a, b) => {
              const wa = rarityWeights[a.rarity] || 0;
              const wb = rarityWeights[b.rarity] || 0;
              if (wb !== wa) return wb - wa;
              return (b.reqScore || 0) - (a.reqScore || 0) || a.name.localeCompare(b.name);
            });
          }
          if (sortOrder === 'name') {
            return items.sort((a, b) => a.name.localeCompare(b.name));
          }
          if (sortOrder === 'status') {
            return items.sort((a, b) => {
              const aUnlocked = this.isCosmeticUnlocked(a) ? 1 : 0;
              const bUnlocked = this.isCosmeticUnlocked(b) ? 1 : 0;
              if (bUnlocked !== aUnlocked) return bUnlocked - aUnlocked;
              return (a.reqScore || 0) - (b.reqScore || 0) || a.name.localeCompare(b.name);
            });
          }
          return items;
        }

        renderBirdSkinsGrid() {
          const gridEl = document.getElementById('bird-skins-grid');
          if (!gridEl) return;
          // Cache current scroll positions so equipping never resets to the top
          const prevScrollTop = gridEl.scrollTop;
          const viewSkinsEl = document.getElementById('view-skins');
          const prevViewScroll = viewSkinsEl ? viewSkinsEl.scrollTop : 0;
          gridEl.innerHTML = '';

          const activeBirdId = this.previewSkinId || this.selectedSkinId;
          const activeBirdSkin = BIRD_SKINS.find(s => s.id === activeBirdId) || BIRD_SKINS[0];
          this.renderSpotlightBox('bird-skin-spotlight', activeBirdSkin, false);

          const filter = this.birdLockerFilter || 'all';
          const sortOrder = this.lockerSortOrder || 'default';
          const query = (this.skinSearchQuery || '').trim().toLowerCase();

          // Step 1: Base Category Filtering
          let filteredSkins = BIRD_SKINS;
          if (filter === 'owned') {
            filteredSkins = filteredSkins.filter(s => this.isCosmeticUnlocked(s));
          } else if (filter === 'locked') {
            filteredSkins = filteredSkins.filter(s => !this.isCosmeticUnlocked(s));
          } else if (filter === 'leaderboard') {
            filteredSkins = filteredSkins.filter(s => s.reqMode === 'leaderboard');
          } else if (filter === 'pokemon') {
            filteredSkins = filteredSkins.filter(s => s.reqMode === 'pokemon' || s.rarity === 'POKEMON');
          } else if (filter === 'meme') {
            filteredSkins = filteredSkins.filter(s => s.reqMode === 'meme' || s.rarity === 'MEME' || s.rarity === 'TROLL');
          } else if (filter === 'easy' || filter === 'medium' || filter === 'hard') {
            filteredSkins = filteredSkins.filter(s => s.reqMode === filter);
          }

          // Step 2: Search Query Filtering
          if (query) {
            filteredSkins = filteredSkins.filter(s =>
              (s.name && s.name.toLowerCase().includes(query)) ||
              (s.desc && s.desc.toLowerCase().includes(query)) ||
              (s.rarity && s.rarity.toLowerCase().includes(query)) ||
              (s.reqText && s.reqText.toLowerCase().includes(query)) ||
              (s.emoji && s.emoji.includes(query))
            );
          }

          // Step 3: Sorting
          const sortedSkins = this.sortCosmetics(filteredSkins, sortOrder);

          // Step 4: Empty state handling
          if (sortedSkins.length === 0) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'lb-empty';
            emptyEl.style.gridColumn = '1 / -1';
            emptyEl.style.padding = '36px 16px';
            emptyEl.style.textAlign = 'center';
            emptyEl.textContent = query
              ? `🔍 No bird skins match "${query}". Try another search term.`
              : '🔒 No bird skins found in this category.';
            gridEl.appendChild(emptyEl);
            return;
          }

          // Step 5: Rendering
          // If a custom sort or search query is active, render unified sorted cards with banner
          if (sortOrder !== 'default' || query) {
            const sortLabels = {
              score_asc: 'Score: Low → High',
              score_desc: 'Score: High → Low',
              rarity: 'Rarest First',
              name: 'Alphabetical A → Z',
              status: 'Owned First'
            };
            const divSortHeader = document.createElement('div');
            divSortHeader.className = 'skins-section-divider owned-header';
            divSortHeader.innerHTML = query
              ? `<span>🔍 SEARCH & SORT RESULTS (${sortedSkins.length} SKINS)</span><span>${sortLabels[sortOrder] || 'Filtered'}</span>`
              : `<span>🔃 SORTED BIRD SKINS (${sortedSkins.length} SKINS)</span><span>${sortLabels[sortOrder] || 'Custom Sort'}</span>`;
            gridEl.appendChild(divSortHeader);

            sortedSkins.forEach(skin => {
              gridEl.appendChild(this.buildCosmeticCard(skin, false));
            });
            this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
            return;
          }

          // Category-specific divider when viewing specific mode/theme
          if (filter === 'easy' || filter === 'medium' || filter === 'hard' || filter === 'pokemon' || filter === 'meme' || filter === 'leaderboard') {
            const divMode = document.createElement('div');
            divMode.className = 'skins-section-divider ' + (filter === 'leaderboard' ? 'leaderboard-header' : (filter === 'pokemon' ? 'pokemon-header' : (filter === 'meme' ? 'meme-header' : (filter === 'easy' ? 'owned-header' : 'locked-header'))));
            divMode.innerHTML = filter === 'leaderboard'
              ? `<span>🏆 LEADERBOARD CHAMPION BIRD SKINS (${sortedSkins.length} • TOP 3 PER MODE & TIMEFRAME)</span><span>1st gets all 3! Daily/Weekly save on reset • All-Time is live</span>`
              : (filter === 'easy'
              ? `<span>🟢 EASY MODE EXCLUSIVE BIRD SKINS (${sortedSkins.length} • UP TO SCORE 150)</span><span>Easy Mode Only</span>`
              : (filter === 'medium'
                ? `<span>🟡 MEDIUM MODE EXCLUSIVE BIRD SKINS (${sortedSkins.length})</span><span>Medium Mode Only</span>`
                : (filter === 'hard'
                  ? `<span>🔴 HARD MODE EXCLUSIVE BIRD SKINS (${sortedSkins.length})</span><span>Hard Mode Only</span>`
                  : (filter === 'pokemon'
                    ? `<span>🔴 POKÉMON BASE-FORM BIRD SKINS (${sortedSkins.length})</span><span>Complete Pokémon Quests!</span>`
                    : `<span>😂 MEME QUEST BIRD SKINS (${sortedSkins.length})</span><span>Complete Meme Quests!</span>`))));
            gridEl.appendChild(divMode);
            sortedSkins.forEach(skin => {
              gridEl.appendChild(this.buildCosmeticCard(skin, false));
            });
            this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
            return;
          }

          // Default 'all' view: Owned section then Locked section
          if (filter === 'all') {
            const ownedList = sortedSkins.filter(s => this.isCosmeticUnlocked(s));
            const lockedList = sortedSkins.filter(s => !this.isCosmeticUnlocked(s));

            const divOwned = document.createElement('div');
            divOwned.className = 'skins-section-divider owned-header';
            divOwned.innerHTML = `<span>✅ OWNED BIRD SKINS (${ownedList.length})</span><span>Click to Equip</span>`;
            gridEl.appendChild(divOwned);
            ownedList.forEach(skin => {
              gridEl.appendChild(this.buildCosmeticCard(skin, false));
            });

            if (lockedList.length > 0) {
              const divLocked = document.createElement('div');
              divLocked.className = 'skins-section-divider locked-header';
              divLocked.innerHTML = `<span>🔒 UNOWNED BIRD SKINS (${lockedList.length})</span><span>Click to 3D-Preview</span>`;
              gridEl.appendChild(divLocked);
              lockedList.forEach(skin => {
                gridEl.appendChild(this.buildCosmeticCard(skin, false));
              });
            }
            this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
            return;
          }

          // Specific 'owned' or 'locked' view
          const divFilterHeader = document.createElement('div');
          divFilterHeader.className = 'skins-section-divider ' + (filter === 'owned' ? 'owned-header' : 'locked-header');
          divFilterHeader.innerHTML = filter === 'owned'
            ? `<span>✅ OWNED BIRD SKINS (${sortedSkins.length})</span><span>Click to Equip</span>`
            : `<span>🔒 UNOWNED BIRD SKINS (${sortedSkins.length})</span><span>Click to 3D-Preview</span>`;
          gridEl.appendChild(divFilterHeader);
          sortedSkins.forEach(skin => {
            gridEl.appendChild(this.buildCosmeticCard(skin, false));
          });

          this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
        }

        renderPipeSkinsGrid() {
          const gridEl = document.getElementById('pipe-skins-grid');
          if (!gridEl) return;
          // Cache current scroll positions so equipping never resets to the top
          const prevScrollTop = gridEl.scrollTop;
          const viewSkinsEl = document.getElementById('view-skins');
          const prevViewScroll = viewSkinsEl ? viewSkinsEl.scrollTop : 0;
          gridEl.innerHTML = '';

          const activePipeId = this.previewPipeSkinId || this.selectedPipeSkinId;
          const activePipeSkin = PIPE_SKINS.find(p => p.id === activePipeId) || PIPE_SKINS[0];
          this.renderSpotlightBox('pipe-skin-spotlight', activePipeSkin, true);

          const filter = this.pipeLockerFilter || 'all';
          const sortOrder = this.lockerSortOrder || 'default';
          const query = (this.skinSearchQuery || '').trim().toLowerCase();

          // Step 1: Base Category Filtering
          let filteredPipes = PIPE_SKINS;
          if (filter === 'owned') {
            filteredPipes = filteredPipes.filter(p => this.isCosmeticUnlocked(p));
          } else if (filter === 'locked') {
            filteredPipes = filteredPipes.filter(p => !this.isCosmeticUnlocked(p));
          } else if (filter === 'pokemon') {
            filteredPipes = filteredPipes.filter(p => p.reqMode === 'pokemon' || p.rarity === 'POKEMON');
          } else if (filter === 'meme') {
            filteredPipes = filteredPipes.filter(p => p.reqMode === 'meme' || p.rarity === 'MEME' || p.rarity === 'TROLL');
          } else if (filter === 'easy' || filter === 'medium' || filter === 'hard') {
            filteredPipes = filteredPipes.filter(p => p.reqMode === filter);
          }

          // Step 2: Search Query Filtering
          if (query) {
            filteredPipes = filteredPipes.filter(p =>
              (p.name && p.name.toLowerCase().includes(query)) ||
              (p.desc && p.desc.toLowerCase().includes(query)) ||
              (p.rarity && p.rarity.toLowerCase().includes(query)) ||
              (p.reqText && p.reqText.toLowerCase().includes(query)) ||
              (p.emoji && p.emoji.includes(query))
            );
          }

          // Step 3: Sorting
          const sortedPipes = this.sortCosmetics(filteredPipes, sortOrder);

          // Step 4: Empty state handling
          if (sortedPipes.length === 0) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'lb-empty';
            emptyEl.style.gridColumn = '1 / -1';
            emptyEl.style.padding = '36px 16px';
            emptyEl.style.textAlign = 'center';
            emptyEl.textContent = query
              ? `🔍 No pipe skins match "${query}". Try another search term.`
              : '🔒 No pipe skins found in this category.';
            gridEl.appendChild(emptyEl);
            return;
          }

          // Step 5: Rendering
          // If a custom sort or search query is active, render unified sorted cards with banner
          if (sortOrder !== 'default' || query) {
            const sortLabels = {
              score_asc: 'Score: Low → High',
              score_desc: 'Score: High → Low',
              rarity: 'Rarest First',
              name: 'Alphabetical A → Z',
              status: 'Owned First'
            };
            const divSortHeader = document.createElement('div');
            divSortHeader.className = 'skins-section-divider owned-header';
            divSortHeader.innerHTML = query
              ? `<span>🔍 SEARCH & SORT RESULTS (${sortedPipes.length} PIPES)</span><span>${sortLabels[sortOrder] || 'Filtered'}</span>`
              : `<span>🔃 SORTED PIPE SKINS (${sortedPipes.length} PIPES)</span><span>${sortLabels[sortOrder] || 'Custom Sort'}</span>`;
            gridEl.appendChild(divSortHeader);

            sortedPipes.forEach(pipeSkin => {
              gridEl.appendChild(this.buildCosmeticCard(pipeSkin, true));
            });
            this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
            return;
          }

          // Category-specific divider when viewing specific mode/theme
          if (filter === 'easy' || filter === 'medium' || filter === 'hard' || filter === 'pokemon' || filter === 'meme') {
            const divMode = document.createElement('div');
            divMode.className = 'skins-section-divider ' + (filter === 'pokemon' ? 'pokemon-header' : (filter === 'meme' ? 'meme-header' : (filter === 'easy' ? 'owned-header' : 'locked-header')));
            divMode.innerHTML = filter === 'easy'
              ? `<span>🟢 EASY MODE EXCLUSIVE PIPE SKINS (${sortedPipes.length} • UP TO SCORE 150)</span><span>Easy Mode Only</span>`
              : (filter === 'medium'
                ? `<span>🟡 MEDIUM MODE EXCLUSIVE PIPE SKINS (${sortedPipes.length})</span><span>Medium Mode Only</span>`
                : (filter === 'hard'
                  ? `<span>🔴 HARD MODE EXCLUSIVE PIPE SKINS (${sortedPipes.length})</span><span>Hard Mode Only</span>`
                  : (filter === 'pokemon'
                    ? `<span>🔴 POKÉMON GYM & POKÉ BALL PIPE SKINS (${sortedPipes.length})</span><span>Complete Pokémon Quests!</span>`
                    : `<span>😂 MEME QUEST PIPE SKINS (${sortedPipes.length})</span><span>Complete Meme Quests!</span>`)));
            gridEl.appendChild(divMode);
            sortedPipes.forEach(pipeSkin => {
              gridEl.appendChild(this.buildCosmeticCard(pipeSkin, true));
            });
            this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
            return;
          }

          // Default 'all' view: Owned section then Locked section
          if (filter === 'all') {
            const ownedList = sortedPipes.filter(p => this.isCosmeticUnlocked(p));
            const lockedList = sortedPipes.filter(p => !this.isCosmeticUnlocked(p));

            const divOwned = document.createElement('div');
            divOwned.className = 'skins-section-divider owned-header';
            divOwned.innerHTML = `<span>✅ OWNED PIPE SKINS (${ownedList.length})</span><span>Click to Equip</span>`;
            gridEl.appendChild(divOwned);
            ownedList.forEach(pipeSkin => {
              gridEl.appendChild(this.buildCosmeticCard(pipeSkin, true));
            });

            if (lockedList.length > 0) {
              const divLocked = document.createElement('div');
              divLocked.className = 'skins-section-divider locked-header';
              divLocked.innerHTML = `<span>🔒 UNOWNED PIPE SKINS (${lockedList.length})</span><span>Click to 3D-Preview</span>`;
              gridEl.appendChild(divLocked);
              lockedList.forEach(pipeSkin => {
                gridEl.appendChild(this.buildCosmeticCard(pipeSkin, true));
              });
            }
            this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
            return;
          }

          // Specific 'owned' or 'locked' view
          const divFilterHeader = document.createElement('div');
          divFilterHeader.className = 'skins-section-divider ' + (filter === 'owned' ? 'owned-header' : 'locked-header');
          divFilterHeader.innerHTML = filter === 'owned'
            ? `<span>✅ OWNED PIPE SKINS (${sortedPipes.length})</span><span>Click to Equip</span>`
            : `<span>🔒 UNOWNED PIPE SKINS (${sortedPipes.length})</span><span>Click to 3D-Preview</span>`;
          gridEl.appendChild(divFilterHeader);
          sortedPipes.forEach(pipeSkin => {
            gridEl.appendChild(this.buildCosmeticCard(pipeSkin, true));
          });

          this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
        }

        renderBgSkinsGrid() {
          const gridEl = document.getElementById('bg-skins-grid');
          if (!gridEl || typeof BACKGROUND_SKINS === 'undefined' || !Array.isArray(BACKGROUND_SKINS)) return;
          const prevScrollTop = gridEl.scrollTop;
          const viewSkinsEl = document.getElementById('view-skins');
          const prevViewScroll = viewSkinsEl ? viewSkinsEl.scrollTop : 0;
          gridEl.innerHTML = '';

          const activeBgId = this.previewBgSkinId || this.selectedBackgroundId || 'bg_classic';
          const activeBgSkin = BACKGROUND_SKINS.find(b => b.id === activeBgId) || BACKGROUND_SKINS[0];
          this.renderSpotlightBox('bg-skin-spotlight', activeBgSkin, 'bg');

          const filter = this.bgLockerFilter || 'all';
          const sortOrder = this.lockerSortOrder || 'default';
          const query = (this.skinSearchQuery || '').trim().toLowerCase();

          let filtered = BACKGROUND_SKINS.slice();
          if (filter === 'owned') {
            filtered = filtered.filter(b => this.isCosmeticUnlocked(b));
          } else if (filter === 'locked') {
            filtered = filtered.filter(b => !this.isCosmeticUnlocked(b));
          } else if (filter === 'case_basic' || filter === 'case_pattern' || filter === 'case_ultimate') {
            filtered = filtered.filter(b => b.caseId === filter || (Array.isArray(b.caseIds) && b.caseIds.includes(filter)));
          }

          if (query) {
            filtered = filtered.filter(b =>
              (b.name && b.name.toLowerCase().includes(query)) ||
              (b.desc && b.desc.toLowerCase().includes(query)) ||
              (b.rarity && b.rarity.toLowerCase().includes(query)) ||
              (b.reqText && b.reqText.toLowerCase().includes(query))
            );
          }

          const sorted = this.sortCosmetics(filtered, sortOrder);
          if (sorted.length === 0) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'lb-empty';
            emptyEl.style.gridColumn = '1 / -1';
            emptyEl.style.padding = '36px 16px';
            emptyEl.style.textAlign = 'center';
            emptyEl.textContent = query
              ? `🔍 No background skins match "${query}".`
              : '📦 No background skins in this category — open Cases in the Duels Shop!';
            gridEl.appendChild(emptyEl);
            this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
            return;
          }

          if (filter === 'all' && sortOrder === 'default' && !query) {
            const ownedList = sorted.filter(b => this.isCosmeticUnlocked(b));
            const lockedList = sorted.filter(b => !this.isCosmeticUnlocked(b));
            const divOwned = document.createElement('div');
            divOwned.className = 'skins-section-divider owned-header';
            divOwned.innerHTML = `<span>✅ OWNED BACKGROUNDS (${ownedList.length})</span><span>Click to Equip</span>`;
            gridEl.appendChild(divOwned);
            ownedList.forEach(b => gridEl.appendChild(this.buildCosmeticCard(b, 'bg')));

            if (lockedList.length > 0) {
              const divLocked = document.createElement('div');
              divLocked.className = 'skins-section-divider locked-header';
              divLocked.innerHTML = `<span>📦 UNLOCKABLE VIA DUEL COINS CASES (${lockedList.length})</span><span>Click to Preview</span>`;
              gridEl.appendChild(divLocked);
              lockedList.forEach(b => gridEl.appendChild(this.buildCosmeticCard(b, 'bg')));
            }
          } else {
            const divHdr = document.createElement('div');
            divHdr.className = 'skins-section-divider owned-header';
            divHdr.innerHTML = `<span>🌄 BACKGROUND SKINS (${sorted.length})</span><span>Earned from 250 / 500 / 1000 🪙 Cases</span>`;
            gridEl.appendChild(divHdr);
            sorted.forEach(b => gridEl.appendChild(this.buildCosmeticCard(b, 'bg')));
          }

          this.restoreLockerScroll(gridEl, viewSkinsEl, prevScrollTop, prevViewScroll);
        }

        persistCosmeticSelectionToServer({ category, isPipe, skinId, prevSkinId, itemName }) {
          if (!this.authToken || !this.currentUser) return;
          const kind = category || (isPipe ? 'pipe' : 'bird');
          const META = {
            bird: {
              seqKey: '_birdSkinSaveSeq',
              pendingKey: '_pendingBirdSkinSave',
              tsKey: '_lastLocalBirdSkinChangeAt',
              userField: 'selectedSkin',
              localField: 'selectedSkinId',
              storageKey: 'flappy3d_skin',
              fallbackId: 'classic',
              payloadKey: 'skinId'
            },
            pipe: {
              seqKey: '_pipeSkinSaveSeq',
              pendingKey: '_pendingPipeSkinSave',
              tsKey: '_lastLocalPipeSkinChangeAt',
              userField: 'selectedPipeSkin',
              localField: 'selectedPipeSkinId',
              storageKey: 'flappy3d_pipe_skin',
              fallbackId: 'classic_pipe',
              payloadKey: 'pipeSkinId'
            },
            bg: {
              seqKey: '_bgSkinSaveSeq',
              pendingKey: '_pendingBgSkinSave',
              tsKey: '_lastLocalBgSkinChangeAt',
              userField: 'selectedBackground',
              localField: 'selectedBackgroundId',
              storageKey: 'flappy3d_background_skin',
              fallbackId: 'bg_classic',
              payloadKey: 'backgroundSkinId'
            }
          };
          const m = META[kind] || META.bird;
          const expectedUser = (this.currentUser.username || '').toLowerCase();
          const reqSeq = (this[m.seqKey] = (this[m.seqKey] || 0) + 1);
          this.currentUser[m.userField] = skinId;
          this[m.pendingKey] = skinId;
          this[m.tsKey] = Date.now();
          this._cosmeticsVersion = (Number(this._cosmeticsVersion) || 0) + 1;

          const sendWithRetry = (attempt = 0) => {
            this.apiRequest('/api/skin', 'POST', {
              [m.payloadKey]: skinId,
              progression: this.getProgressionSyncPayload()
            })
              .then((res) => {
                if (!this.currentUser || (this.currentUser.username || '').toLowerCase() !== expectedUser || this[m.seqKey] !== reqSeq) {
                  return;
                }
                this[m.pendingKey] = null;
                this[m.tsKey] = Date.now();
                if (res && typeof res.cosmeticsVersion === 'number') {
                  this._cosmeticsVersion = Math.max(this._cosmeticsVersion || 0, res.cosmeticsVersion);
                }
                if (res && res.trollQuests) this.currentUser.trollQuests = res.trollQuests;
                if (res && res.careerStats) this.currentUser.careerStats = res.careerStats;
                const confirmedId = (res && res[m.userField]) || skinId;
                this.currentUser[m.userField] = confirmedId;
                this[m.localField] = confirmedId;
                try { localStorage.setItem(m.storageKey, confirmedId); } catch (_) {}
                if (this.currentAppView === 'skins') {
                  this.showLockerToast(`✅ Equipped ${itemName}!`, false);
                }
              })
              .catch((err) => {
                if (!this.currentUser || (this.currentUser.username || '').toLowerCase() !== expectedUser || this[m.seqKey] !== reqSeq) {
                  return;
                }
                const status = err && err.status;
                if (status !== 401 && status !== 403 && attempt < 2) {
                  setTimeout(() => sendWithRetry(attempt + 1), (attempt + 1) * 600);
                  return;
                }
                this[m.pendingKey] = null;
                if (status === 401) {
                  this[m.tsKey] = 0;
                  this.showLockerToast('🔒 Your login session expired — please log in again to save skins.', true);
                  this.clearLoggedInUser(true);
                  return;
                }
                if (status === 403) {
                  const catalog = kind === 'bg' ? (typeof BACKGROUND_SKINS !== 'undefined' ? BACKGROUND_SKINS : []) : (kind === 'pipe' ? PIPE_SKINS : BIRD_SKINS);
                  const revertTarget = (prevSkinId && prevSkinId !== skinId) ? prevSkinId : m.fallbackId;
                  const revertItem = catalog.find(x => x.id === revertTarget) || catalog[0];
                  this[m.tsKey] = 0;
                  if (revertItem) {
                    this[m.localField] = revertItem.id;
                    this.currentUser[m.userField] = revertItem.id;
                    try { localStorage.setItem(m.storageKey, revertItem.id); } catch (_) {}
                    if (kind === 'bg' && typeof this.applyBackgroundVisualsOnly === 'function') {
                      this.applyBackgroundVisualsOnly(revertItem);
                    } else if (kind === 'pipe') {
                      this.applyPipeSkinVisualsOnly(revertItem, false);
                    } else if (kind === 'bird') {
                      this.applySkinVisualsOnly(revertItem, false);
                    }
                  }
                  if (this.currentAppView === 'skins') {
                    if (kind === 'bg') this.renderBgSkinsGrid();
                    else if (kind === 'pipe') this.renderPipeSkinsGrid();
                    else this.renderBirdSkinsGrid();
                    this.updatePreviewBanner();
                  }
                  this.showLockerToast(`❌ ${(err && err.message) || 'Could not equip skin.'}`, true);
                  this.apiRequest('/api/me')
                    .then((data) => {
                      if (data && data.user && typeof this.applyLiveUserSync === 'function') {
                        this.applyLiveUserSync(data.user);
                      }
                    })
                    .catch(() => {});
                  return;
                }
                this.showLockerToast(`⚠️ Could not save "${itemName}": ${(err && err.message) || 'Connection error'}`, true);
              });
          };
          sendWithRetry(0);
        }

        applyBackgroundSkin(bgSkinId, saveToServer = false, force = false, skipProfileUpdate = false) {
          if (typeof BACKGROUND_SKINS === 'undefined' || !Array.isArray(BACKGROUND_SKINS)) return;
          const bg = BACKGROUND_SKINS.find(b => b.id === bgSkinId) || BACKGROUND_SKINS[0];
          if (!bg) return;
          if (!force && !this.isCosmeticUnlocked(bg)) return;

          const prevBgId = this.selectedBackgroundId || 'bg_classic';
          this.selectedBackgroundId = bg.id;
          try { localStorage.setItem('flappy3d_background_skin', bg.id); } catch (_) {}

          if (typeof this.applyBackgroundVisualsOnly === 'function') {
            this.applyBackgroundVisualsOnly(bg);
          }
          if (!skipProfileUpdate) {
            this.updateProfileRecordPills();
          }

          if (saveToServer) {
            if (this.authToken && this.currentUser) {
              this.persistCosmeticSelectionToServer({
                category: 'bg',
                skinId: bg.id,
                prevSkinId: prevBgId,
                itemName: bg.name
              });
            } else if (this.currentAppView === 'skins') {
              this.showLockerToast(`✅ Equipped ${bg.name}`, false);
            }
          }
        }

        compressImageToDataUrl(file) {
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Could not read selected image file.'));
            reader.onload = () => {
              const img = new Image();
              img.onerror = () => reject(new Error('Invalid or unsupported image file.'));
              img.onload = () => {
                // Crisp Full HD 1080p maximum resolution with high-quality bicubic scaling
                const maxW = 1920;
                const maxH = 1080;
                const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
                const w = Math.max(2, Math.round(img.width * scale));
                const h = Math.max(2, Math.round(img.height * scale));
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, w, h);

                const encodeAt = (q) => {
                  let u = canvas.toDataURL('image/webp', q);
                  if (!u || !u.startsWith('data:image/webp')) {
                    u = canvas.toDataURL('image/jpeg', q);
                  }
                  return u;
                };

                let out = encodeAt(0.94);
                if (out.length > 2800000) out = encodeAt(0.88);
                if (out.length > 3600000) out = encodeAt(0.82);
                if (out.length > 4400000) out = encodeAt(0.75);
                resolve(out);
              };
              img.src = reader.result;
            };
            reader.readAsDataURL(file);
          });
        }

        formatVideoTrimTime(sec) {
          const s = Math.max(0, Number(sec) || 0);
          const mins = Math.floor(s / 60);
          const rem = (s - mins * 60).toFixed(1).padStart(4, '0');
          return `${mins}:${rem}`;
        }

        readBlobAsDataUrl(blob) {
          return new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onerror = () => reject(new Error('Could not read video data.'));
            r.onload = () => resolve(String(r.result || ''));
            r.readAsDataURL(blob);
          });
        }

        captureVideoPosterAt(videoEl, targetSec) {
          return new Promise((resolve) => {
            const doCapture = () => {
              try {
                const vw = Math.max(2, videoEl.videoWidth || 1280);
                const vh = Math.max(2, videoEl.videoHeight || 720);
                const scale = Math.min(1, 1280 / vw, 720 / vh);
                const c = document.createElement('canvas');
                c.width = Math.max(2, Math.round(vw * scale));
                c.height = Math.max(2, Math.round(vh * scale));
                const ctx = c.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(videoEl, 0, 0, c.width, c.height);
                let out = c.toDataURL('image/webp', 0.88);
                if (!out || !out.startsWith('data:image/webp')) {
                  out = c.toDataURL('image/jpeg', 0.88);
                }
                resolve(out);
              } catch (_) {
                resolve(null);
              }
            };
            let finished = false;
            const onSeeked = () => {
              if (finished) return;
              finished = true;
              clearTimeout(timer);
              doCapture();
            };
            const timer = setTimeout(onSeeked, 800);
            videoEl.addEventListener('seeked', onSeeked, { once: true });
            try {
              videoEl.currentTime = Math.max(0, Math.min((videoEl.duration || 1) - 0.02, targetSec));
            } catch (_) {
              onSeeked();
            }
          });
        }

        async reencodeTrimmedVideoHD(file, startSec, endSec, onProgress = null, abortSignal = null) {
          const objUrl = URL.createObjectURL(file);
          const video = document.createElement('video');
          video.muted = true;
          video.playsInline = true;
          video.preload = 'auto';
          video.src = objUrl;

          try {
            await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('Timed out loading video.')), 15000);
              video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
              video.onerror = () => { clearTimeout(timer); reject(new Error('Unsupported video format. Try MP4 or WebM.')); };
            });

            if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
              throw new Error('Your browser does not support video compression. Please choose an MP4/WebM file under 8.5 MB.');
            }

            const clipDur = Math.max(0.25, Math.min(30, endSec - startSec));
            const vw = Math.max(2, video.videoWidth || 1280);
            const vh = Math.max(2, video.videoHeight || 720);
            // Full 1080p for clips <= 12s, crisp 720p HD for 12s-30s clips
            const maxW = clipDur <= 12 ? 1920 : 1280;
            const maxH = clipDur <= 12 ? 1080 : 720;
            const scale = Math.min(1, maxW / vw, maxH / vh);
            const tw = Math.max(2, Math.round((vw * scale) / 2) * 2);
            const th = Math.max(2, Math.round((vh * scale) / 2) * 2);

            const canvas = document.createElement('canvas');
            canvas.width = tw;
            canvas.height = th;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';

            const mimeCandidates = [
              'video/webm;codecs=vp9',
              'video/webm;codecs=vp8',
              'video/mp4',
              'video/webm'
            ];
            const chosenMime = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || '';
            // Target crisp high bitrate that always fits cleanly under ~8.2 MB
            const targetBps = Math.max(1000000, Math.min(5000000, Math.floor((7800000 * 8) / clipDur)));
            const stream = canvas.captureStream(30);
            const recorderOpts = { videoBitsPerSecond: targetBps };
            if (chosenMime) recorderOpts.mimeType = chosenMime;
            const recorder = new MediaRecorder(stream, recorderOpts);

            const chunks = [];
            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };

            // Seek to startSec before recording
            await new Promise((resolve) => {
              const tmr = setTimeout(resolve, 1000);
              video.addEventListener('seeked', () => { clearTimeout(tmr); resolve(); }, { once: true });
              try { video.currentTime = startSec; } catch (_) { clearTimeout(tmr); resolve(); }
            });
            ctx.drawImage(video, 0, 0, tw, th);

            const stoppedPromise = new Promise((resolve, reject) => {
              recorder.onstop = () => resolve();
              recorder.onerror = (e) => reject(new Error((e && e.error && e.error.message) || 'Video encoding failed.'));
            });

            recorder.start(250);
            await video.play();

            await new Promise((resolve, reject) => {
              let rafId = null;
              let done = false;
              const startWall = performance.now();
              const finish = (err = null) => {
                if (done) return;
                done = true;
                if (rafId) cancelAnimationFrame(rafId);
                try { video.pause(); } catch (_) {}
                try { if (recorder.state !== 'inactive') recorder.stop(); } catch (_) {}
                if (err) reject(err);
                else resolve();
              };
              const tick = () => {
                if (done) return;
                if (abortSignal && abortSignal.aborted) {
                  finish(new Error('Encoding cancelled.'));
                  return;
                }
                if (video.readyState >= 2) {
                  ctx.drawImage(video, 0, 0, tw, th);
                }
                const curRel = Math.max(0, (video.currentTime || startSec) - startSec);
                const pct = Math.min(1, curRel / clipDur);
                if (onProgress) onProgress(pct, curRel, clipDur);

                if (video.ended || video.currentTime >= endSec - 0.03 || (performance.now() - startWall) > (clipDur + 4) * 1000) {
                  finish();
                  return;
                }
                rafId = requestAnimationFrame(tick);
              };
              rafId = requestAnimationFrame(tick);
            });

            await stoppedPromise;
            if (abortSignal && abortSignal.aborted) {
              throw new Error('Encoding cancelled.');
            }
            const outBlob = new Blob(chunks, { type: (chosenMime || 'video/webm').split(';')[0] });
            const videoDataUrl = await this.readBlobAsDataUrl(outBlob);
            return { videoDataUrl, width: tw, height: th, clipDur };
          } finally {
            try { video.pause(); } catch (_) {}
            try { video.removeAttribute('src'); video.load(); } catch (_) {}
            try { URL.revokeObjectURL(objUrl); } catch (_) {}
          }
        }

        closeVideoTrimmerModal() {
          const st = this._videoTrimState;
          if (st) {
            if (st.abortController) {
              try { st.abortController.aborted = true; } catch (_) {}
            }
            if (st.previewRaf) {
              cancelAnimationFrame(st.previewRaf);
              st.previewRaf = null;
            }
            if (st.videoEl) {
              try { st.videoEl.pause(); } catch (_) {}
              try { st.videoEl.removeAttribute('src'); st.videoEl.load(); } catch (_) {}
            }
            if (st.objUrl) {
              try { URL.revokeObjectURL(st.objUrl); } catch (_) {}
            }
            this._videoTrimState = null;
          }
          const modal = document.getElementById('bg-video-trim-modal');
          if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
          }
        }

        async openVideoTrimmerModal(file) {
          const modal = document.getElementById('bg-video-trim-modal');
          const videoEl = document.getElementById('bg-trim-preview-video');
          if (!modal || !videoEl) return;

          this.closeVideoTrimmerModal();

          const metaEl = document.getElementById('video-trim-meta');
          const badgeEl = document.getElementById('video-trim-preview-badge');
          const durPillEl = document.getElementById('video-trim-duration-pill');
          const filmstripEl = document.getElementById('video-trim-filmstrip');
          const dimLeftEl = document.getElementById('video-trim-dim-left');
          const dimRightEl = document.getElementById('video-trim-dim-right');
          const selEl = document.getElementById('video-trim-selection');
          const playheadEl = document.getElementById('video-trim-playhead');
          const timelineEl = document.getElementById('video-trim-timeline-wrap');
          const startSlider = document.getElementById('bg-trim-start-slider');
          const endSlider = document.getElementById('bg-trim-end-slider');
          const startLabel = document.getElementById('video-trim-start-label');
          const endLabel = document.getElementById('video-trim-end-label');
          const playPauseBtn = document.getElementById('btn-trim-play-pause');
          const jumpStartBtn = document.getElementById('btn-trim-jump-start');
          const selectMaxBtn = document.getElementById('btn-trim-select-max');
          const progressWrap = document.getElementById('video-trim-progress-wrap');
          const progressBar = document.getElementById('video-trim-progress-bar');
          const statusEl = document.getElementById('video-trim-status');
          const applyBtn = document.getElementById('btn-video-trim-apply');
          const cancelBtn = document.getElementById('btn-video-trim-cancel');
          const closeBtn = document.getElementById('btn-video-trim-close');

          const objUrl = URL.createObjectURL(file);
          const MAX_CLIP_SEC = 30.0;
          const MIN_CLIP_SEC = 0.5;

          const st = {
            file,
            objUrl,
            videoEl,
            duration: 10,
            startSec: 0,
            endSec: 10,
            busy: false,
            abortController: { aborted: false },
            previewRaf: null
          };
          this._videoTrimState = st;

          if (filmstripEl) filmstripEl.innerHTML = '';
          if (progressWrap) progressWrap.style.display = 'none';
          if (progressBar) progressBar.style.width = '0%';
          if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = '⏳ Loading video...'; }
          if (statusEl) statusEl.textContent = 'Loading HD video preview...';

          modal.style.display = 'flex';
          modal.classList.add('active');

          videoEl.muted = true;
          videoEl.playsInline = true;
          videoEl.src = objUrl;

          try {
            await new Promise((resolve, reject) => {
              const tmr = setTimeout(() => reject(new Error('Timed out loading video metadata.')), 15000);
              videoEl.onloadedmetadata = () => { clearTimeout(tmr); resolve(); };
              videoEl.onerror = () => { clearTimeout(tmr); reject(new Error('Unsupported video format. Please pick an MP4 or WebM video.')); };
            });
          } catch (err) {
            this.closeVideoTrimmerModal();
            this.showLockerToast(`❌ ${err.message}`, true);
            return;
          }
          if (this._videoTrimState !== st) return;

          const rawDur = Number(videoEl.duration);
          const duration = (Number.isFinite(rawDur) && rawDur > 0.2) ? rawDur : 5.0;
          const minClip = Math.min(MIN_CLIP_SEC, duration);
          st.duration = duration;
          st.startSec = 0;
          st.endSec = Math.min(duration, MAX_CLIP_SEC);

          const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
          const vw = videoEl.videoWidth || 1280;
          const vh = videoEl.videoHeight || 720;
          const isFastPass = (
            file.size <= 8.8 * 1024 * 1024 &&
            /^video\/(mp4|webm|ogg)$/i.test(file.type || '')
          );
          if (metaEl) {
            metaEl.textContent = `${vw}×${vh} · ${this.formatVideoTrimTime(duration)} total · ${sizeMb} MB${duration > MAX_CLIP_SEC ? ' · Drag timeline or sliders to pick any 30s section!' : ' · Drag handles if you want only part of the video!'}`;
          }
          if (startSlider && endSlider) {
            startSlider.min = '0';
            startSlider.max = String(duration);
            startSlider.step = '0.1';
            endSlider.min = '0';
            endSlider.max = String(duration);
            endSlider.step = '0.1';
          }
          if (selectMaxBtn) {
            selectMaxBtn.textContent = duration <= MAX_CLIP_SEC ? '↔️ Use Full Video' : '↔️ Reset to First 30s';
          }
          if (applyBtn) {
            applyBtn.disabled = false;
            applyBtn.textContent = '🚀 Apply HD Video Background';
          }
          if (statusEl) {
            statusEl.textContent = isFastPass
              ? '⚡ Instant Full-Quality Mode ready (zero re-encoding quality loss)!'
              : '🎬 Large video detected — will trim & encode your selected section in crisp HD!';
          }

          const syncTrimUI = (seekTo = null) => {
            const clipLen = Math.max(0, st.endSec - st.startSec);
            const leftPct = (st.startSec / duration) * 100;
            const rightPct = (st.endSec / duration) * 100;
            if (dimLeftEl) dimLeftEl.style.width = `${leftPct}%`;
            if (dimRightEl) dimRightEl.style.width = `${Math.max(0, 100 - rightPct)}%`;
            if (selEl) {
              selEl.style.left = `${leftPct}%`;
              selEl.style.width = `${Math.max(1, rightPct - leftPct)}%`;
            }
            if (startSlider) startSlider.value = st.startSec.toFixed(1);
            if (endSlider) endSlider.value = st.endSec.toFixed(1);
            if (startLabel) startLabel.textContent = this.formatVideoTrimTime(st.startSec);
            if (endLabel) endLabel.textContent = this.formatVideoTrimTime(st.endSec);
            if (durPillEl) durPillEl.textContent = `Selected: ${clipLen.toFixed(1)}s / 30.0s max`;
            if (badgeEl) {
              badgeEl.textContent = `▶️ ${this.formatVideoTrimTime(st.startSec)} → ${this.formatVideoTrimTime(st.endSec)} (${clipLen.toFixed(1)}s / 30s max)`;
            }
            if (typeof seekTo === 'number' && Number.isFinite(seekTo)) {
              try { videoEl.currentTime = Math.max(0, Math.min(duration - 0.02, seekTo)); } catch (_) {}
            }
          };

          const setStartSec = (val) => {
            let ns = Math.max(0, Math.min(duration - minClip, Number(val) || 0));
            let ne = st.endSec;
            if (ne < ns + minClip) ne = Math.min(duration, ns + minClip);
            if (ne - ns > MAX_CLIP_SEC) ne = Math.min(duration, ns + MAX_CLIP_SEC);
            st.startSec = ns;
            st.endSec = ne;
            syncTrimUI(ns);
          };

          const setEndSec = (val) => {
            let ne = Math.max(minClip, Math.min(duration, Number(val) || duration));
            let ns = st.startSec;
            if (ns > ne - minClip) ns = Math.max(0, ne - minClip);
            if (ne - ns > MAX_CLIP_SEC) ns = Math.max(0, ne - MAX_CLIP_SEC);
            st.startSec = ns;
            st.endSec = ne;
            syncTrimUI(Math.max(ns, ne - 0.5));
          };

          syncTrimUI(0);

          // Generate 8-frame visual filmstrip asynchronously without blocking preview playback
          (async () => {
            const stripUrl = URL.createObjectURL(file);
            const stripVid = document.createElement('video');
            stripVid.muted = true;
            stripVid.playsInline = true;
            stripVid.preload = 'auto';
            stripVid.src = stripUrl;
            try {
              await new Promise((res, rej) => {
                const t = setTimeout(() => rej(new Error('timeout')), 8000);
                stripVid.onloadedmetadata = () => { clearTimeout(t); res(); };
                stripVid.onerror = () => { clearTimeout(t); rej(new Error('err')); };
              });
              const thumbCount = 8;
              const tc = document.createElement('canvas');
              tc.width = 160;
              tc.height = 90;
              const tctx = tc.getContext('2d');
              for (let i = 0; i < thumbCount; i++) {
                if (this._videoTrimState !== st) break;
                const ts = Math.min(duration - 0.05, ((i + 0.5) / thumbCount) * duration);
                await new Promise((res) => {
                  const tm = setTimeout(res, 600);
                  stripVid.addEventListener('seeked', () => { clearTimeout(tm); res(); }, { once: true });
                  try { stripVid.currentTime = Math.max(0, ts); } catch (_) { clearTimeout(tm); res(); }
                });
                if (this._videoTrimState !== st) break;
                tctx.drawImage(stripVid, 0, 0, 160, 90);
                const img = document.createElement('img');
                img.src = tc.toDataURL('image/jpeg', 0.65);
                img.alt = '';
                if (filmstripEl) filmstripEl.appendChild(img);
              }
            } catch (_) {
            } finally {
              try { stripVid.removeAttribute('src'); stripVid.load(); } catch (_) {}
              try { URL.revokeObjectURL(stripUrl); } catch (_) {}
            }
          })();

          // Start looping preview between [startSec, endSec]
          try { await videoEl.play(); } catch (_) {}
          if (playPauseBtn) playPauseBtn.textContent = videoEl.paused ? '▶️ Play' : '⏸️ Pause';

          const previewLoop = () => {
            if (this._videoTrimState !== st) return;
            if (!st.busy) {
              if (videoEl.currentTime < st.startSec - 0.05 || videoEl.currentTime >= st.endSec - 0.03) {
                try { videoEl.currentTime = st.startSec; } catch (_) {}
              }
              if (playheadEl && duration > 0) {
                const pct = Math.max(0, Math.min(100, (videoEl.currentTime / duration) * 100));
                playheadEl.style.left = `${pct}%`;
              }
            }
            st.previewRaf = requestAnimationFrame(previewLoop);
          };
          st.previewRaf = requestAnimationFrame(previewLoop);

          // Bind controls cleanly (use onclick/oninput to avoid duplicate bindings across re-opens)
          if (startSlider) startSlider.oninput = (e) => { if (!st.busy) setStartSec(parseFloat(e.target.value)); };
          if (endSlider) endSlider.oninput = (e) => { if (!st.busy) setEndSec(parseFloat(e.target.value)); };

          // Drag timeline directly to slide the selection window or drag either edge handle
          if (timelineEl) {
            timelineEl.onpointerdown = (ev) => {
              if (st.busy) return;
              ev.preventDefault();
              const rect = timelineEl.getBoundingClientRect();
              if (rect.width <= 0) return;
              const clickRatio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
              const clickTime = clickRatio * duration;
              const edgeTol = Math.max(0.4, duration * 0.035);
              let dragMode = 'window';
              if (Math.abs(clickTime - st.startSec) <= edgeTol) dragMode = 'left';
              else if (Math.abs(clickTime - st.endSec) <= edgeTol) dragMode = 'right';
              const initStart = st.startSec;
              const initEnd = st.endSec;
              const windowLen = initEnd - initStart;
              const dragOffset = clickTime - initStart;

              const onMove = (mv) => {
                if (this._videoTrimState !== st || st.busy) return;
                const r = Math.max(0, Math.min(1, (mv.clientX - rect.left) / rect.width));
                const t = r * duration;
                if (dragMode === 'left') {
                  setStartSec(t);
                } else if (dragMode === 'right') {
                  setEndSec(t);
                } else {
                  const newStart = Math.max(0, Math.min(duration - windowLen, t - dragOffset));
                  st.startSec = newStart;
                  st.endSec = Math.min(duration, newStart + windowLen);
                  syncTrimUI(newStart);
                }
              };
              const onUp = () => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
              if (dragMode === 'window' && (clickTime < st.startSec || clickTime > st.endSec)) {
                const centeredStart = Math.max(0, Math.min(duration - windowLen, clickTime - windowLen * 0.5));
                st.startSec = centeredStart;
                st.endSec = Math.min(duration, centeredStart + windowLen);
                syncTrimUI(centeredStart);
              }
            };
          }

          if (playPauseBtn) {
            playPauseBtn.onclick = (e) => {
              e.stopPropagation();
              if (st.busy) return;
              if (videoEl.paused) {
                if (videoEl.currentTime < st.startSec || videoEl.currentTime >= st.endSec) {
                  videoEl.currentTime = st.startSec;
                }
                videoEl.play().catch(() => {});
                playPauseBtn.textContent = '⏸️ Pause';
              } else {
                videoEl.pause();
                playPauseBtn.textContent = '▶️ Play';
              }
            };
          }
          if (jumpStartBtn) {
            jumpStartBtn.onclick = (e) => {
              e.stopPropagation();
              if (st.busy) return;
              try { videoEl.currentTime = st.startSec; } catch (_) {}
            };
          }
          if (selectMaxBtn) {
            selectMaxBtn.onclick = (e) => {
              e.stopPropagation();
              if (st.busy) return;
              st.startSec = 0;
              st.endSec = Math.min(duration, MAX_CLIP_SEC);
              syncTrimUI(0);
            };
          }
          if (closeBtn) closeBtn.onclick = (e) => { e.stopPropagation(); this.closeVideoTrimmerModal(); };
          if (cancelBtn) cancelBtn.onclick = (e) => { e.stopPropagation(); this.closeVideoTrimmerModal(); };
          modal.onclick = (e) => { if (e.target === modal && !st.busy) this.closeVideoTrimmerModal(); };

          if (applyBtn) {
            applyBtn.onclick = async (e) => {
              e.stopPropagation();
              if (st.busy) return;
              st.busy = true;
              st.abortController = { aborted: false };
              applyBtn.disabled = true;
              applyBtn.textContent = '⏳ Preparing HD Video...';
              if (progressWrap) progressWrap.style.display = 'block';
              if (progressBar) progressBar.style.width = '8%';

              const spotStatusEl = document.getElementById('bg-upload-status-text');
              try {
                try { videoEl.pause(); } catch (_) {}
                if (statusEl) statusEl.textContent = '📸 Capturing HD thumbnail...';
                const poster = await this.captureVideoPosterAt(videoEl, st.startSec);
                if (this._videoTrimState !== st || st.abortController.aborted) return;

                let payloadVideoDataUrl = '';
                let outStartSec = st.startSec;
                let outEndSec = st.endSec;
                let outWidth = vw;
                let outHeight = vh;
                let outSourceDur = duration;

                if (isFastPass) {
                  if (statusEl) statusEl.textContent = '⚡ Packaging original HD video (zero quality loss)...';
                  if (progressBar) progressBar.style.width = '55%';
                  payloadVideoDataUrl = await this.readBlobAsDataUrl(file);
                } else {
                  if (statusEl) statusEl.textContent = '🎬 Encoding trimmed HD video clip...';
                  const encoded = await this.reencodeTrimmedVideoHD(
                    file,
                    st.startSec,
                    st.endSec,
                    (pct, curRel, clipDur) => {
                      const barPct = Math.round(10 + pct * 75);
                      if (progressBar) progressBar.style.width = `${barPct}%`;
                      if (statusEl) statusEl.textContent = `🎬 Encoding HD clip... ${Math.round(pct * 100)}% (${curRel.toFixed(1)}s / ${clipDur.toFixed(1)}s)`;
                    },
                    st.abortController
                  );
                  payloadVideoDataUrl = encoded.videoDataUrl;
                  outStartSec = 0;
                  outEndSec = encoded.clipDur;
                  outSourceDur = encoded.clipDur;
                  outWidth = encoded.width;
                  outHeight = encoded.height;
                }

                if (this._videoTrimState !== st || st.abortController.aborted) return;
                if (progressBar) progressBar.style.width = '90%';
                if (statusEl) statusEl.textContent = '☁️ Uploading HD video to your account...';
                if (spotStatusEl) spotStatusEl.textContent = '☁️ Uploading HD video background...';

                const res = await this.apiRequest('/api/user/background-media', 'POST', {
                  mediaType: 'video',
                  videoDataUrl: payloadVideoDataUrl,
                  poster,
                  startSec: Number(outStartSec.toFixed(2)),
                  endSec: Number(outEndSec.toFixed(2)),
                  sourceDurationSec: Number(outSourceDur.toFixed(2)),
                  width: outWidth,
                  height: outHeight,
                  autoEquip: true
                });

                if (res && res.ok) {
                  if (progressBar) progressBar.style.width = '100%';
                  this.currentUser.customBackgroundVideo = res.customBackgroundVideo;
                  this.currentUser.customBgUpdatedAt = res.customBgUpdatedAt;
                  this.closeVideoTrimmerModal();
                  this.applyBackgroundSkin('bg_custom_video', false, true);
                  this.renderBgSkinsGrid();
                  this.showLockerToast(`🎬 Equipped HD Video Background (${Number(res.clipDurationSec || (outEndSec - outStartSec)).toFixed(1)}s)!`, false);
                }
              } catch (err) {
                if (this._videoTrimState === st) {
                  st.busy = false;
                  applyBtn.disabled = false;
                  applyBtn.textContent = '🚀 Apply HD Video Background';
                  if (progressWrap) progressWrap.style.display = 'none';
                  if (statusEl) statusEl.textContent = `❌ ${err.message || 'Video upload failed.'}`;
                }
                if (spotStatusEl) spotStatusEl.textContent = `❌ ${err.message || 'Video upload failed.'}`;
                if (!String(err.message || '').toLowerCase().includes('cancel')) {
                  this.showLockerToast(`❌ ${err.message || 'Video upload failed.'}`, true);
                }
              }
            };
          }
        }

        async uploadCustomBackgroundMedia(mediaType, file) {
          if (!this.authToken || !this.currentUser) {
            this.showLockerToast('🔒 Please log in first to upload custom backgrounds.', true);
            return;
          }
          const statusEl = document.getElementById('bg-upload-status-text');
          try {
            if (mediaType === 'video') {
              await this.openVideoTrimmerModal(file);
              return;
            }
            if (statusEl) statusEl.textContent = '⏳ Optimizing Full HD 1080p picture...';
            const imageDataUrl = await this.compressImageToDataUrl(file);
            if (statusEl) statusEl.textContent = '☁️ Saving Full HD picture...';
            const res = await this.apiRequest('/api/user/background-media', 'POST', {
              mediaType: 'image',
              imageDataUrl,
              autoEquip: true
            });
            if (res && res.ok) {
              this.currentUser.customBackgroundImage = res.customBackgroundImage;
              this.currentUser.customBgUpdatedAt = res.customBgUpdatedAt;
              this.applyBackgroundSkin('bg_custom_image', false, true);
              this.renderBgSkinsGrid();
              this.showLockerToast('🖼️ Uploaded & equipped Full HD Picture Background!', false);
            }
          } catch (err) {
            if (statusEl) statusEl.textContent = `❌ ${err.message}`;
            this.showLockerToast(`❌ Upload failed: ${err.message}`, true);
          }
        }

        // ------------------------------------------------------------------------
        // PRO 3D BACKGROUND DRAWING STUDIO (bg_custom_draw — 1% 250 / 2.5% 500 CASE)
        // ------------------------------------------------------------------------
        openBackgroundDrawStudio() {
          const modal = document.getElementById('bg-draw-studio-modal');
          if (!modal) return;
          if (!this._drawStudioInitialized) {
            this.initBackgroundDrawStudio();
          }
          modal.style.display = 'flex';
          modal.classList.add('active');
          document.body.classList.add('draw-studio-open');
          if (typeof this.syncHideCustomBgSceneryUI === 'function') {
            this.syncHideCustomBgSceneryUI();
          }

          const st = this._drawStudio;
          if (st && st.ctx && st.canvas) {
            if (typeof st.fitCanvasFrame === 'function') {
              st.fitCanvasFrame();
              requestAnimationFrame(() => {
                st.fitCanvasFrame();
                if (typeof st.renderMountainGuide === 'function') st.renderMountainGuide();
              });
            }
            const savedSrc = (this.currentUser && this.currentUser.customBackgroundDrawing) || this._localCustomDrawingDataUrl;
            if (savedSrc && st.loadedSrc !== savedSrc) {
              const img = new Image();
              img.onload = () => {
                st.ctx.save();
                st.ctx.globalAlpha = 1;
                st.ctx.shadowBlur = 0;
                st.ctx.imageSmoothingEnabled = true;
                st.ctx.imageSmoothingQuality = 'high';
                st.ctx.clearRect(0, 0, st.canvas.width, st.canvas.height);
                st.ctx.drawImage(img, 0, 0, st.canvas.width, st.canvas.height);
                st.ctx.restore();
                st.loadedSrc = savedSrc;
                st.pushHistory();
              };
              img.src = savedSrc;
            } else if (st.history.length === 0) {
              st.applyPreset('sky_day');
            }
          }
        }

        closeBackgroundDrawStudio() {
          const modal = document.getElementById('bg-draw-studio-modal');
          document.body.classList.remove('draw-studio-open');
          if (!modal) return;
          modal.style.display = 'none';
          modal.classList.remove('active');
        }

        initBackgroundDrawStudio() {
          const modal = document.getElementById('bg-draw-studio-modal');
          const stageEl = document.getElementById('draw-canvas-stage');
          const frameEl = document.getElementById('draw-canvas-frame');
          const canvas = document.getElementById('bg-draw-main-canvas');
          const previewCanvas = document.getElementById('bg-draw-preview-canvas');
          const guideCanvas = document.getElementById('bg-draw-guide-canvas');
          if (!modal || !canvas || !previewCanvas) return;
          this._drawStudioInitialized = true;

          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          const pCtx = previewCanvas.getContext('2d');
          const gCtx = guideCanvas ? guideCanvas.getContext('2d') : null;
          const statusEl = document.getElementById('draw-studio-status');
          const colorPicker = document.getElementById('draw-color-picker');
          const colorHexLabel = document.getElementById('draw-color-hex');
          const sizeSlider = document.getElementById('draw-size-slider');
          const sizeVal = document.getElementById('draw-size-val');
          const opacitySlider = document.getElementById('draw-opacity-slider');
          const opacityVal = document.getElementById('draw-opacity-val');
          const symSelect = document.getElementById('draw-symmetry-select');
          const presetSelect = document.getElementById('draw-preset-select');
          const mountainGuideBtn = document.getElementById('btn-draw-mountain-guide');

          let initialGuideOn = true;
          try {
            const savedGuide = localStorage.getItem('flappy3d_draw_mountain_guide');
            if (savedGuide === '0' || savedGuide === 'false') initialGuideOn = false;
          } catch (_) {}

          const st = {
            canvas,
            previewCanvas,
            guideCanvas,
            ctx,
            pCtx,
            gCtx,
            tool: 'brush',
            color: '#38bdf8',
            size: 16,
            opacity: 1.0,
            symmetry: 'none',
            showMountainGuide: initialGuideOn,
            rainbowHue: 0,
            drawing: false,
            startX: 0,
            startY: 0,
            lastX: 0,
            lastY: 0,
            loadedSrc: null,
            history: [],
            historyIndex: -1,
            setStatus: (msg) => { if (statusEl) statusEl.textContent = msg; },
            fitCanvasFrame: () => {
              if (!stageEl || !frameEl) return;
              const cs = window.getComputedStyle ? window.getComputedStyle(stageEl) : null;
              const padX = cs ? ((parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)) : 24;
              const padY = cs ? ((parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)) : 16;
              const availW = Math.max(160, stageEl.clientWidth - padX);
              const availH = Math.max(90, stageEl.clientHeight - padY);
              const scale = Math.min(availW / 16, availH / 9);
              const fitW = Math.max(160, Math.floor(scale * 16));
              const fitH = Math.max(90, Math.floor(scale * 9));
              frameEl.style.width = `${fitW}px`;
              frameEl.style.height = `${fitH}px`;
            },
            renderMountainGuide: () => {
              if (!gCtx || !guideCanvas) return;
              const W = guideCanvas.width;
              const H = guideCanvas.height;
              gCtx.clearRect(0, 0, W, H);
              if (!st.showMountainGuide) return;

              // Exact cover-aspect texture mapping matching models-3d.js applyCoverAspectToBgTexture()
              const imgAspect = W / H;
              const viewW = Math.max(1, window.innerWidth || 1920);
              const viewH = Math.max(1, window.innerHeight || 1080);
              const viewAspect = viewW / viewH;
              let rx = 1, ry = 1, ox = 0, oy = 0;
              if (imgAspect > viewAspect) {
                rx = viewAspect / imgAspect;
                ox = (1 - rx) * 0.5;
              } else {
                ry = imgAspect / viewAspect;
                oy = (1 - ry) * 0.5;
              }

              // Visible screen rectangle inside the 1920x1080 drawing canvas
              const visLeft = ox * W;
              const visRight = (ox + rx) * W;
              const visTop = (1 - (oy + ry)) * H;
              const visBottom = (1 - oy) * H;
              const visW = Math.max(1, visRight - visLeft);
              const visH = Math.max(1, visBottom - visTop);

              // Project a 3D world point (wx, wy, wz) through the live Three.js camera onto exact canvas pixels
              const cam = this.camera;
              if (cam && typeof cam.updateMatrixWorld === 'function') {
                cam.updateMatrixWorld();
              }
              const projectWorldToCanvas = (wx, wy, wz) => {
                if (cam && typeof THREE !== 'undefined' && typeof THREE.Vector3 === 'function') {
                  const v = new THREE.Vector3(wx, wy, wz).project(cam);
                  const uScreen = (v.x + 1) * 0.5;
                  const vScreen = (v.y + 1) * 0.5;
                  return {
                    x: (ox + uScreen * rx) * W,
                    y: (1 - (oy + vScreen * ry)) * H
                  };
                }
                // Deterministic perspective fallback (fov=46 deg, camera=(-0.8, 6.2, 16.2), lookAt=(1.3, 5.5, 0))
                const dz = Math.max(1, 16.2 - wz);
                const centerY = 6.2 + (5.5 - 6.2) * (dz / 16.2);
                const halfH = dz * Math.tan((46 * Math.PI) / 360);
                const vScreen = 0.5 + (wy - centerY) / (2 * halfH);
                const halfW = halfH * viewAspect;
                const centerX = -0.8 + (1.3 - (-0.8)) * (dz / 16.2);
                const uScreen = 0.5 + (wx - centerX) / (2 * halfW);
                return {
                  x: (ox + uScreen * rx) * W,
                  y: (1 - (oy + vScreen * ry)) * H
                };
              };

              const groundYWorld = (typeof CONFIG !== 'undefined' && typeof CONFIG.groundY === 'number') ? CONFIG.groundY : 0;
              // Exact 3D heights from models-3d.js createEnvironment():
              // - Ground top edge back: y = groundY, z = -18
              // - Far mountains: z = -15..-20, radius = 4.5..7.0 -> peak Y = radius * 1.334 = 6.00..9.34
              // - Near hills: z = -8..-11.5, radius = 2.6..4.2 -> peak Y = radius * 1.334 = 3.47..5.60
              const groundHorizonY = Math.max(0, Math.min(H, projectWorldToCanvas(1.3, groundYWorld, -18).y));
              const farMinPeakY = Math.max(0, Math.min(H, projectWorldToCanvas(1.3, groundYWorld + 6.0, -18).y));
              const farMaxPeakY = Math.max(0, Math.min(H, projectWorldToCanvas(1.3, groundYWorld + 9.34, -15.2).y));
              const nearAvgPeakY = Math.max(0, Math.min(H, projectWorldToCanvas(1.3, groundYWorld + 4.8, -9.2).y));

              gCtx.save();

              // 1. Draw subtle Far Mountain Range silhouette (matches real scrolling 3D cones)
              const farPeaks = [
                { u: 0.04, peakY: farMinPeakY + (farMaxPeakY - farMinPeakY) * 0.55, halfW: 0.14 },
                { u: 0.18, peakY: farMaxPeakY + (farMinPeakY - farMaxPeakY) * 0.12, halfW: 0.16 },
                { u: 0.34, peakY: farMinPeakY + (farMaxPeakY - farMinPeakY) * 0.45, halfW: 0.15 },
                { u: 0.50, peakY: farMaxPeakY, halfW: 0.17 },
                { u: 0.67, peakY: farMinPeakY + (farMaxPeakY - farMinPeakY) * 0.60, halfW: 0.15 },
                { u: 0.83, peakY: farMaxPeakY + (farMinPeakY - farMaxPeakY) * 0.18, halfW: 0.16 },
                { u: 0.97, peakY: farMinPeakY + (farMaxPeakY - farMinPeakY) * 0.40, halfW: 0.14 }
              ];
              gCtx.fillStyle = 'rgba(30, 41, 82, 0.34)';
              gCtx.strokeStyle = 'rgba(147, 197, 253, 0.55)';
              gCtx.lineWidth = 3;
              for (let i = 0; i < farPeaks.length; i++) {
                const pk = farPeaks[i];
                const cx = visLeft + pk.u * visW;
                const hw = pk.halfW * visW;
                gCtx.beginPath();
                gCtx.moveTo(cx - hw, groundHorizonY);
                gCtx.lineTo(cx, pk.peakY);
                gCtx.lineTo(cx + hw, groundHorizonY);
                gCtx.closePath();
                gCtx.fill();
                gCtx.stroke();
              }

              // 2. Draw Near Hills silhouette
              const nearPeaks = [
                { u: 0.10, peakY: nearAvgPeakY + 20, halfW: 0.11 },
                { u: 0.27, peakY: nearAvgPeakY - 14, halfW: 0.12 },
                { u: 0.43, peakY: nearAvgPeakY + 12, halfW: 0.10 },
                { u: 0.59, peakY: nearAvgPeakY - 10, halfW: 0.12 },
                { u: 0.76, peakY: nearAvgPeakY + 16, halfW: 0.11 },
                { u: 0.92, peakY: nearAvgPeakY - 8, halfW: 0.12 }
              ];
              gCtx.fillStyle = 'rgba(22, 101, 52, 0.30)';
              gCtx.strokeStyle = 'rgba(134, 239, 172, 0.48)';
              gCtx.lineWidth = 2.5;
              for (let i = 0; i < nearPeaks.length; i++) {
                const nk = nearPeaks[i];
                const cx = visLeft + nk.u * visW;
                const hw = nk.halfW * visW;
                gCtx.beginPath();
                gCtx.moveTo(cx - hw, groundHorizonY + 4);
                gCtx.lineTo(cx, nk.peakY);
                gCtx.lineTo(cx + hw, groundHorizonY + 4);
                gCtx.closePath();
                gCtx.fill();
                gCtx.stroke();
              }

              // 3. Draw 3D Ground Coverage Zone (from ground horizon down to bottom)
              gCtx.fillStyle = 'rgba(15, 23, 42, 0.48)';
              gCtx.fillRect(0, groundHorizonY, W, Math.max(0, H - groundHorizonY));

              // Helper for crisp readable guide pill labels
              const drawLabelPill = (text, x, y, bg, border, fg) => {
                gCtx.save();
                gCtx.font = '800 22px system-ui, -apple-system, Segoe UI, sans-serif';
                const m = gCtx.measureText(text);
                const padX = 16;
                const boxW = m.width + padX * 2;
                const boxH = 38;
                const bx = Math.max(12, Math.min(W - boxW - 12, x));
                const by = Math.max(10, Math.min(H - boxH - 10, y));
                gCtx.fillStyle = bg;
                gCtx.strokeStyle = border;
                gCtx.lineWidth = 2;
                gCtx.beginPath();
                if (typeof gCtx.roundRect === 'function') {
                  gCtx.roundRect(bx, by, boxW, boxH, 10);
                } else {
                  gCtx.rect(bx, by, boxW, boxH);
                }
                gCtx.fill();
                gCtx.stroke();
                gCtx.fillStyle = fg;
                gCtx.textBaseline = 'middle';
                gCtx.fillText(text, bx + padX, by + boxH * 0.5 + 1);
                gCtx.restore();
              };

              // 4. Dashed Tallest Mountain Peak Line
              gCtx.save();
              gCtx.setLineDash([16, 10]);
              gCtx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
              gCtx.lineWidth = 3;
              gCtx.beginPath();
              gCtx.moveTo(0, farMaxPeakY);
              gCtx.lineTo(W, farMaxPeakY);
              gCtx.stroke();

              // 5. Dashed Ground Horizon Line
              gCtx.strokeStyle = 'rgba(74, 222, 128, 0.85)';
              gCtx.lineWidth = 3;
              gCtx.beginPath();
              gCtx.moveTo(0, groundHorizonY);
              gCtx.lineTo(W, groundHorizonY);
              gCtx.stroke();
              gCtx.restore();

              // 6. If current viewport aspect crops top/bottom or left/right of 16:9, draw exact visible screen frame
              const hasCropY = visTop > 4 || visBottom < H - 4;
              const hasCropX = visLeft > 4 || visRight < W - 4;
              if (hasCropY || hasCropX) {
                gCtx.fillStyle = 'rgba(2, 6, 23, 0.30)';
                if (visTop > 0) gCtx.fillRect(0, 0, W, visTop);
                if (visBottom < H) gCtx.fillRect(0, visBottom, W, H - visBottom);
                if (visLeft > 0) gCtx.fillRect(0, visTop, visLeft, visH);
                if (visRight < W) gCtx.fillRect(visRight, visTop, W - visRight, visH);

                gCtx.save();
                gCtx.setLineDash([14, 10]);
                gCtx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
                gCtx.lineWidth = 3;
                gCtx.strokeRect(visLeft + 2, visTop + 2, Math.max(1, visW - 4), Math.max(1, visH - 4));
                gCtx.restore();

                drawLabelPill(
                  '📺 Visible Screen Edge (Current Window)',
                  visLeft + 18,
                  visTop + 14,
                  'rgba(2, 132, 199, 0.86)',
                  'rgba(125, 211, 252, 0.95)',
                  '#f0f9ff'
                );
              }

              // Labels for Sky, Mountain Peaks & Ground
              const skyLabelY = Math.max(visTop + (hasCropY ? 60 : 18), Math.min(farMaxPeakY - 52, visTop + 24));
              if (farMaxPeakY - visTop > 95) {
                drawLabelPill(
                  '✨ 100% Clear Visible Sky (Above Mountains)',
                  W - 515,
                  skyLabelY,
                  'rgba(15, 23, 42, 0.82)',
                  'rgba(56, 189, 248, 0.78)',
                  '#bae6fd'
                );
              }
              drawLabelPill(
                '🏔️ Tallest Mountains Reach Here (Scrolling)',
                20,
                Math.max(visTop + 16, farMaxPeakY - 46),
                'rgba(15, 23, 42, 0.85)',
                'rgba(250, 204, 21, 0.85)',
                '#fef08a'
              );
              drawLabelPill(
                '🌿 3D Ground & Near Hills (Covered in Game)',
                20,
                Math.min(H - 50, groundHorizonY + 14),
                'rgba(15, 23, 42, 0.86)',
                'rgba(74, 222, 128, 0.85)',
                '#bbf7d0'
              );

              gCtx.restore();
            },
            setColor: (hex) => {
              st.color = hex;
              if (colorPicker) colorPicker.value = hex;
              if (colorHexLabel) colorHexLabel.textContent = String(hex).toUpperCase();
              modal.querySelectorAll('.draw-swatch').forEach(sw => {
                sw.classList.toggle('active', String(sw.getAttribute('data-color') || '').toLowerCase() === String(hex).toLowerCase());
              });
            },
            pushHistory: () => {
              try {
                const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
                if (st.historyIndex < st.history.length - 1) {
                  st.history = st.history.slice(0, st.historyIndex + 1);
                }
                st.history.push(snap);
                if (st.history.length > 25) st.history.shift();
                st.historyIndex = st.history.length - 1;
              } catch (_) {}
            },
            undo: () => {
              if (st.historyIndex > 0) {
                st.historyIndex--;
                ctx.putImageData(st.history[st.historyIndex], 0, 0);
                st.setStatus(`↩️ Undo (${st.historyIndex + 1}/${st.history.length})`);
              }
            },
            redo: () => {
              if (st.historyIndex < st.history.length - 1) {
                st.historyIndex++;
                ctx.putImageData(st.history[st.historyIndex], 0, 0);
                st.setStatus(`↪️ Redo (${st.historyIndex + 1}/${st.history.length})`);
              }
            },
            applyPreset: (presetKey) => {
              const w = canvas.width;
              const h = canvas.height;
              ctx.save();
              ctx.globalAlpha = 1;
              ctx.shadowBlur = 0;
              if (presetKey === 'solid_white') {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, w, h);
              } else if (presetKey === 'solid_black') {
                ctx.fillStyle = '#09090b';
                ctx.fillRect(0, 0, w, h);
              } else if (presetKey === 'sky_sunset') {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, '#31105f');
                g.addColorStop(0.45, '#e11d48');
                g.addColorStop(0.78, '#f97316');
                g.addColorStop(1, '#fde047');
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);
              } else if (presetKey === 'sky_night') {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, '#020617');
                g.addColorStop(0.6, '#0f172a');
                g.addColorStop(1, '#1e1b4b');
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);
                ctx.fillStyle = '#fef9c3';
                for (let i = 0; i < 110; i++) {
                  const sx = Math.random() * w;
                  const sy = Math.random() * h * 0.85;
                  const sr = 0.7 + Math.random() * 2.0;
                  ctx.beginPath();
                  ctx.arc(sx, sy, sr, 0, Math.PI * 2);
                  ctx.fill();
                }
              } else if (presetKey === 'sky_cyber') {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, '#090418');
                g.addColorStop(0.55, '#2e1065');
                g.addColorStop(1, '#0f172a');
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);
                ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
                ctx.lineWidth = 1.5;
                for (let y = h * 0.58; y < h; y += 26) {
                  ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
                }
                for (let x = 0; x <= w; x += 48) {
                  ctx.beginPath(); ctx.moveTo(w * 0.5 + (x - w * 0.5) * 0.3, h * 0.58); ctx.lineTo(x, h); ctx.stroke();
                }
              } else if (presetKey === 'sky_aurora') {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, '#021224');
                g.addColorStop(0.5, '#064e3b');
                g.addColorStop(1, '#1e1b4b');
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);
              } else {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, '#0284c7');
                g.addColorStop(0.55, '#38bdf8');
                g.addColorStop(1, '#bae6fd');
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, w, h);
              }
              ctx.restore();
              st.pushHistory();
            }
          };
          this._drawStudio = st;

          const getSymmetryPoints = (x, y) => {
            const w = canvas.width;
            const h = canvas.height;
            if (st.symmetry === 'horizontal') return [[x, y], [w - x, y]];
            if (st.symmetry === 'vertical') return [[x, y], [x, h - y]];
            if (st.symmetry === 'quad') return [[x, y], [w - x, y], [x, h - y], [w - x, h - y]];
            return [[x, y]];
          };

          const getCanvasCoords = (e) => {
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / Math.max(1, rect.width);
            const scaleY = canvas.height / Math.max(1, rect.height);
            const rawX = (e.clientX - rect.left) * scaleX;
            const rawY = (e.clientY - rect.top) * scaleY;
            return {
              x: Math.max(0, Math.min(canvas.width, rawX)),
              y: Math.max(0, Math.min(canvas.height, rawY))
            };
          };

          const hexToRgba = (hex) => {
            const clean = String(hex || '#38bdf8').replace('#', '');
            const r = parseInt(clean.slice(0, 2), 16) || 0;
            const g = parseInt(clean.slice(2, 4), 16) || 0;
            const b = parseInt(clean.slice(4, 6), 16) || 0;
            return [r, g, b, Math.round(st.opacity * 255)];
          };

          const floodFill = (startX, startY) => {
            const w = canvas.width;
            const h = canvas.height;
            const sx = Math.max(0, Math.min(w - 1, Math.floor(startX)));
            const sy = Math.max(0, Math.min(h - 1, Math.floor(startY)));
            const imgData = ctx.getImageData(0, 0, w, h);
            const d = imgData.data;
            const baseIdx = (sy * w + sx) * 4;
            const tr = d[baseIdx], tg = d[baseIdx + 1], tb = d[baseIdx + 2], ta = d[baseIdx + 3];
            const [fr, fg, fb, fa] = hexToRgba(st.color);
            if (Math.abs(tr - fr) < 4 && Math.abs(tg - fg) < 4 && Math.abs(tb - fb) < 4 && Math.abs(ta - fa) < 4) return;
            const tol = 34;
            const match = (i) => (
              Math.abs(d[i] - tr) <= tol &&
              Math.abs(d[i + 1] - tg) <= tol &&
              Math.abs(d[i + 2] - tb) <= tol &&
              Math.abs(d[i + 3] - ta) <= tol
            );
            const visited = new Uint8Array(w * h);
            const stack = [sx, sy];
            while (stack.length > 0) {
              const cy = stack.pop();
              const cx = stack.pop();
              const p = cy * w + cx;
              if (visited[p]) continue;
              const idx = p * 4;
              if (!match(idx)) continue;
              visited[p] = 1;
              d[idx] = fr; d[idx + 1] = fg; d[idx + 2] = fb; d[idx + 3] = 255;
              if (cx > 0 && !visited[p - 1]) { stack.push(cx - 1, cy); }
              if (cx < w - 1 && !visited[p + 1]) { stack.push(cx + 1, cy); }
              if (cy > 0 && !visited[p - w]) { stack.push(cx, cy - 1); }
              if (cy < h - 1 && !visited[p + w]) { stack.push(cx, cy + 1); }
            }
            ctx.putImageData(imgData, 0, 0);
          };

          const drawStar = (targetCtx, cx, cy, outerR) => {
            const innerR = outerR * 0.45;
            targetCtx.beginPath();
            for (let i = 0; i < 10; i++) {
              const r = i % 2 === 0 ? outerR : innerR;
              const ang = (Math.PI / 5) * i - Math.PI / 2;
              const px = cx + Math.cos(ang) * r;
              const py = cy + Math.sin(ang) * r;
              if (i === 0) targetCtx.moveTo(px, py);
              else targetCtx.lineTo(px, py);
            }
            targetCtx.closePath();
            targetCtx.fill();
          };

          const strokeSegment = (x0, y0, x1, y1) => {
            const pts0 = getSymmetryPoints(x0, y0);
            const pts1 = getSymmetryPoints(x1, y1);
            const activeColor = st.tool === 'rainbow'
              ? `hsl(${(st.rainbowHue = (st.rainbowHue + 4) % 360)}, 95%, 58%)`
              : (st.tool === 'eraser' ? '#0f172a' : st.color);

            ctx.save();
            ctx.globalAlpha = st.tool === 'spray' ? Math.min(0.45, st.opacity) : st.opacity;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = activeColor;
            ctx.fillStyle = activeColor;

            if (st.tool === 'neon') {
              ctx.shadowColor = activeColor;
              ctx.shadowBlur = Math.max(10, st.size * 1.4);
              ctx.lineWidth = Math.max(2, st.size * 0.7);
            } else if (st.tool === 'pencil') {
              ctx.shadowBlur = 0;
              ctx.lineWidth = Math.max(1, Math.min(8, st.size * 0.45));
            } else {
              ctx.shadowBlur = st.tool === 'brush' ? Math.max(1, st.size * 0.18) : 0;
              ctx.shadowColor = activeColor;
              ctx.lineWidth = st.size;
            }

            for (let k = 0; k < pts0.length; k++) {
              const [ax, ay] = pts0[k];
              const [bx, by] = pts1[k];
              if (st.tool === 'spray') {
                const radius = Math.max(8, st.size * 1.8);
                const dots = Math.max(14, Math.floor(st.size * 2.2));
                for (let d = 0; d < dots; d++) {
                  const ang = Math.random() * Math.PI * 2;
                  const dist = Math.random() * radius;
                  ctx.fillRect(bx + Math.cos(ang) * dist, by + Math.sin(ang) * dist, 1.8, 1.8);
                }
              } else {
                ctx.beginPath();
                ctx.moveTo(ax, ay);
                ctx.lineTo(bx, by);
                ctx.stroke();
              }
            }
            ctx.restore();
          };

          const drawShapeOn = (targetCtx, x0, y0, x1, y1) => {
            targetCtx.save();
            targetCtx.globalAlpha = st.opacity;
            targetCtx.strokeStyle = st.color;
            targetCtx.fillStyle = st.color;
            targetCtx.lineWidth = Math.max(1, st.size * 0.65);
            targetCtx.lineCap = 'round';
            targetCtx.lineJoin = 'round';

            if (st.tool === 'line') {
              targetCtx.beginPath();
              targetCtx.moveTo(x0, y0);
              targetCtx.lineTo(x1, y1);
              targetCtx.stroke();
            } else if (st.tool === 'rect' || st.tool === 'rect_fill') {
              const rx = Math.min(x0, x1);
              const ry = Math.min(y0, y1);
              const rw = Math.abs(x1 - x0);
              const rh = Math.abs(y1 - y0);
              if (st.tool === 'rect_fill') targetCtx.fillRect(rx, ry, rw, rh);
              else targetCtx.strokeRect(rx, ry, rw, rh);
            } else if (st.tool === 'circle' || st.tool === 'circle_fill') {
              const cx = (x0 + x1) * 0.5;
              const cy = (y0 + y1) * 0.5;
              const radX = Math.max(1, Math.abs(x1 - x0) * 0.5);
              const radY = Math.max(1, Math.abs(y1 - y0) * 0.5);
              targetCtx.beginPath();
              targetCtx.ellipse(cx, cy, radX, radY, 0, 0, Math.PI * 2);
              if (st.tool === 'circle_fill') targetCtx.fill();
              else targetCtx.stroke();
            }
            targetCtx.restore();
          };

          const isShapeTool = (t) => ['line', 'rect', 'rect_fill', 'circle', 'circle_fill'].includes(t);

          canvas.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const pt = getCanvasCoords(e);
            if (st.tool === 'eyedropper') {
              const ex = Math.max(0, Math.min(canvas.width - 1, Math.floor(pt.x)));
              const ey = Math.max(0, Math.min(canvas.height - 1, Math.floor(pt.y)));
              const px = ctx.getImageData(ex, ey, 1, 1).data;
              const pickedHex = '#' + [px[0], px[1], px[2]].map(v => v.toString(16).padStart(2, '0')).join('');
              st.setColor(pickedHex);
              st.tool = 'brush';
              modal.querySelectorAll('.draw-tool-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-tool') === 'brush'));
              st.setStatus(`💧 Picked color ${pickedHex.toUpperCase()}`);
              return;
            }
            if (st.tool === 'bucket') {
              floodFill(pt.x, pt.y);
              st.pushHistory();
              st.setStatus('🪣 Area filled!');
              return;
            }
            if (st.tool === 'star') {
              ctx.save();
              ctx.globalAlpha = st.opacity;
              ctx.fillStyle = st.color;
              ctx.shadowColor = st.color;
              ctx.shadowBlur = Math.max(4, st.size * 0.6);
              getSymmetryPoints(pt.x, pt.y).forEach(([sx, sy]) => drawStar(ctx, sx, sy, Math.max(10, st.size * 1.6)));
              ctx.restore();
              st.pushHistory();
              st.setStatus('⭐ Star stamped!');
              return;
            }

            st.drawing = true;
            st.startX = pt.x;
            st.startY = pt.y;
            st.lastX = pt.x;
            st.lastY = pt.y;
            if (!isShapeTool(st.tool)) {
              strokeSegment(pt.x, pt.y, pt.x + 0.01, pt.y + 0.01);
            }
          });

          const onPointerMove = (e) => {
            if (!st.drawing) return;
            const pt = getCanvasCoords(e);
            if (isShapeTool(st.tool)) {
              st.lastX = pt.x;
              st.lastY = pt.y;
              pCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
              drawShapeOn(pCtx, st.startX, st.startY, st.lastX, st.lastY);
            } else {
              strokeSegment(st.lastX, st.lastY, pt.x, pt.y);
              st.lastX = pt.x;
              st.lastY = pt.y;
            }
          };

          const onPointerUp = (e) => {
            if (!st.drawing) return;
            st.drawing = false;
            if (isShapeTool(st.tool)) {
              const pt = getCanvasCoords(e);
              const endX = Number.isFinite(pt.x) ? pt.x : st.lastX;
              const endY = Number.isFinite(pt.y) ? pt.y : st.lastY;
              pCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
              drawShapeOn(ctx, st.startX, st.startY, endX, endY);
            }
            st.pushHistory();
          };

          window.addEventListener('pointermove', onPointerMove);
          window.addEventListener('pointerup', onPointerUp);

          // Bind Toolbar Buttons & Controls
          modal.querySelectorAll('.draw-tool-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              st.tool = btn.getAttribute('data-tool') || 'brush';
              modal.querySelectorAll('.draw-tool-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              st.setStatus(`Tool selected: ${btn.textContent.trim()}`);
            });
          });
          modal.querySelectorAll('.draw-swatch').forEach(sw => {
            sw.addEventListener('click', (e) => {
              e.stopPropagation();
              const c = sw.getAttribute('data-color');
              if (c) st.setColor(c);
            });
          });
          if (colorPicker) {
            colorPicker.addEventListener('input', (e) => st.setColor(e.target.value));
          }
          if (sizeSlider) {
            sizeSlider.addEventListener('input', (e) => {
              st.size = Math.max(1, Math.min(96, Number(e.target.value) || 16));
              if (sizeVal) sizeVal.textContent = `${st.size}px`;
            });
          }
          if (opacitySlider) {
            opacitySlider.addEventListener('input', (e) => {
              const pct = Math.max(10, Math.min(100, Number(e.target.value) || 100));
              st.opacity = pct / 100;
              if (opacityVal) opacityVal.textContent = `${pct}%`;
            });
          }
          if (symSelect) {
            symSelect.addEventListener('change', (e) => {
              st.symmetry = e.target.value || 'none';
              st.setStatus(`Symmetry: ${st.symmetry.toUpperCase()}`);
            });
          }
          if (presetSelect) {
            presetSelect.addEventListener('change', (e) => {
              const val = e.target.value;
              if (val) {
                st.applyPreset(val);
                e.target.value = '';
                st.setStatus('✨ Backdrop preset applied!');
              }
            });
          }

          const syncMountainGuideBtn = () => {
            if (!mountainGuideBtn) return;
            mountainGuideBtn.classList.toggle('active', Boolean(st.showMountainGuide));
            mountainGuideBtn.setAttribute('aria-pressed', st.showMountainGuide ? 'true' : 'false');
            mountainGuideBtn.textContent = st.showMountainGuide ? '🏔️ Mountain Guide: ON' : '🏔️ Mountain Guide: OFF';
          };
          syncMountainGuideBtn();
          if (mountainGuideBtn) {
            mountainGuideBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              st.showMountainGuide = !st.showMountainGuide;
              try {
                localStorage.setItem('flappy3d_draw_mountain_guide', st.showMountainGuide ? '1' : '0');
              } catch (_) {}
              syncMountainGuideBtn();
              st.renderMountainGuide();
              st.setStatus(st.showMountainGuide
                ? '🏔️ Mountain & visibility guide ON (overlay only — not saved onto your art!)'
                : '🏔️ Mountain guide hidden');
            });
          }

          const drawHideSceneryBtn = document.getElementById('btn-draw-hide-scenery');
          if (drawHideSceneryBtn) {
            if (typeof this.syncHideCustomBgSceneryUI === 'function') {
              this.syncHideCustomBgSceneryUI();
            }
            drawHideSceneryBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              const nextVal = !Boolean(this.settings && this.settings.hideCustomBgScenery);
              if (typeof this.setHideCustomBgScenery === 'function') {
                this.setHideCustomBgScenery(nextVal, true);
              }
              if (nextVal && st.showMountainGuide) {
                st.showMountainGuide = false;
                try { localStorage.setItem('flappy3d_draw_mountain_guide', '0'); } catch (_) {}
                syncMountainGuideBtn();
                st.renderMountainGuide();
              }
              st.setStatus(nextVal
                ? '✨ Clouds & Terrain HIDDEN — your entire 16:9 drawing will be visible in-game!'
                : '☁️🏔️ Clouds & Terrain restored (normal 3D scenery)');
            });
          }

          const handleStudioResize = () => {
            if (!modal.classList.contains('active')) return;
            st.fitCanvasFrame();
            st.renderMountainGuide();
          };
          window.addEventListener('resize', handleStudioResize);
          if (typeof ResizeObserver === 'function' && stageEl) {
            try {
              const ro = new ResizeObserver(() => handleStudioResize());
              ro.observe(stageEl);
            } catch (_) {}
          }

          const undoBtn = document.getElementById('btn-draw-undo');
          const redoBtn = document.getElementById('btn-draw-redo');
          const clearBtn = document.getElementById('btn-draw-clear');
          const closeBtn = document.getElementById('btn-draw-studio-close');
          const dlBtn = document.getElementById('btn-draw-download');
          const saveBtn = document.getElementById('btn-draw-save-apply');

          if (undoBtn) undoBtn.addEventListener('click', (e) => { e.stopPropagation(); st.undo(); });
          if (redoBtn) redoBtn.addEventListener('click', (e) => { e.stopPropagation(); st.redo(); });
          if (clearBtn) clearBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            st.applyPreset('sky_day');
            st.setStatus('🗑️ Canvas reset to clean sky!');
          });
          if (closeBtn) closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.closeBackgroundDrawStudio(); });
          modal.addEventListener('click', (e) => {
            if (e.target === modal) this.closeBackgroundDrawStudio();
          });
          if (dlBtn) dlBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            try {
              const link = document.createElement('a');
              link.download = 'flappy3d-custom-background.png';
              link.href = canvas.toDataURL('image/png');
              link.click();
            } catch (_) {}
          });
          if (saveBtn) saveBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.saveCustomBackgroundDrawing();
          });

          window.addEventListener('keydown', (e) => {
            if (!modal.classList.contains('active')) return;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
              e.preventDefault();
              if (e.shiftKey) st.redo();
              else st.undo();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
              e.preventDefault();
              st.redo();
            }
          });
        }

        async saveCustomBackgroundDrawing() {
          const st = this._drawStudio;
          const saveBtn = document.getElementById('btn-draw-save-apply');
          if (!st || !st.canvas) return;
          if (!this.authToken || !this.currentUser) {
            st.setStatus('🔑 Please log in to save your drawn background!');
            return;
          }

          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = '⏳ Saving...';
          }
          st.setStatus('☁️ Saving lossless Full HD artwork...');
          try {
            // Prioritize 100% lossless Full HD PNG so drawn artwork stays razor-sharp with zero chroma grain!
            const MAX_DRAW_CHARS = 4500000;
            let dataUrl = st.canvas.toDataURL('image/png');
            if (!dataUrl || dataUrl.length > MAX_DRAW_CHARS) {
              // If extremely complex artwork exceeds 4.5M chars, keep it lossless PNG at 1600x900 before ever touching lossy codecs
              const tmp = document.createElement('canvas');
              tmp.width = 1600;
              tmp.height = 900;
              const tCtx = tmp.getContext('2d');
              tCtx.imageSmoothingEnabled = true;
              tCtx.imageSmoothingQuality = 'high';
              tCtx.drawImage(st.canvas, 0, 0, tmp.width, tmp.height);
              dataUrl = tmp.toDataURL('image/png');
            }
            if (!dataUrl || dataUrl.length > MAX_DRAW_CHARS) {
              dataUrl = st.canvas.toDataURL('image/webp', 0.98);
            }
            if (!dataUrl || (!dataUrl.startsWith('data:image/png') && !dataUrl.startsWith('data:image/webp')) || dataUrl.length > MAX_DRAW_CHARS) {
              dataUrl = st.canvas.toDataURL('image/jpeg', 0.96);
            }
            const res = await this.apiRequest('/api/user/background-media', 'POST', {
              mediaType: 'draw',
              imageDataUrl: dataUrl,
              autoEquip: true
            });
            if (res && res.ok) {
              this.currentUser.customBackgroundDrawing = res.customBackgroundDrawing;
              this.currentUser.customBgUpdatedAt = res.customBgUpdatedAt;
              this._localCustomDrawingDataUrl = res.customBackgroundDrawing;
              st.loadedSrc = res.customBackgroundDrawing;
              this.applyBackgroundSkin('bg_custom_draw', false, true);
              this.renderBgSkinsGrid();
              st.setStatus('✅ Saved & applied to your 3D Background!');
              this.showLockerToast('🎨 Saved & equipped your Custom Drawn Background!', false);
              setTimeout(() => this.closeBackgroundDrawStudio(), 650);
            }
          } catch (err) {
            st.setStatus(`❌ ${err.message}`);
            this.showLockerToast(`❌ Save failed: ${err.message}`, true);
          } finally {
            if (saveBtn) {
              saveBtn.disabled = false;
              saveBtn.textContent = '💾 Save & Apply Background';
            }
          }
        }

        // ------------------------------------------------------------------------
        // APPLYING BIRD SKINS & PIPE SKINS IN 3D
        // ------------------------------------------------------------------------
        applySkin(skinId, saveToServer = false, force = false, skipProfileUpdate = false) {
          const skin = BIRD_SKINS.find(s => s.id === skinId) || BIRD_SKINS[0];
          if (!force && !this.isCosmeticUnlocked(skin)) return;

          const prevSkinId = this.selectedSkinId;
          this.selectedSkinId = skin.id;
          try { localStorage.setItem('flappy3d_skin', skin.id); } catch (_) {}

          this.applySkinVisualsOnly(skin, skipProfileUpdate);

          if (saveToServer) {
            if (this.authToken && this.currentUser) {
              this.persistCosmeticSelectionToServer({
                isPipe: false,
                skinId: skin.id,
                prevSkinId,
                itemName: skin.name
              });
            } else if (this.currentAppView === 'skins') {
              this.showLockerToast(`✅ Equipped ${skin.name} (Guest Local)`, false);
            }
          }
        }

        applySkinVisualsOnly(skin, skipProfileUpdate = false, skipDomUpdate = false) {
          this.currentSkin = skin;
          if (!skipDomUpdate) {
            const labelEl = document.getElementById('current-skin-label');
            if (labelEl) labelEl.textContent = skin.name;
            const birdPreviewEmoji = document.getElementById('loadout-bird-preview-emoji');
            if (birdPreviewEmoji) birdPreviewEmoji.textContent = skin.emoji || '🐤';
            const birdPreviewBadge = document.getElementById('loadout-bird-preview-badge');
            if (birdPreviewBadge && skin.body !== undefined) {
              const hex = '#' + skin.body.toString(16).padStart(6, '0');
              birdPreviewBadge.style.background = `linear-gradient(135deg, ${hex}55 0%, ${hex}22 100%)`;
              birdPreviewBadge.style.borderColor = hex;
            }
          }

          const isPokemon = skin.category === 'pokemon' || (skin.modelPreset && skin.modelPreset.startsWith('poke_'));

          if (this.standardBirdBodyGroup) {
            this.standardBirdBodyGroup.visible = !isPokemon;
          }
          if (this.leftWingPivot) {
            this.leftWingPivot.visible = !isPokemon;
          }
          if (this.rightWingPivot) {
            this.rightWingPivot.visible = !isPokemon;
          }
          if (this.defaultTailGroup) {
            this.defaultTailGroup.visible = !isPokemon && !skin.hideDefaultTail;
          }
          if (this.fierceBrowGroup) {
            this.fierceBrowGroup.visible = !isPokemon && Boolean(skin.fierceBrow);
          }

          if (this.birdMats) {
            const hasBump = Boolean(skin.bumpType && skin.bumpType !== 'none' && this.bumpTextures && this.bumpTextures[skin.bumpType]);
            const bumpMap = hasBump
              ? this.bumpTextures[skin.bumpType]
              : ((this.bumpTextures && this.bumpTextures.flat) || null);

            this.birdMats.body.color.setHex(skin.body);
            this.birdMats.body.emissive.setHex(skin.emissive || 0x000000);
            this.birdMats.body.emissiveIntensity = skin.rarity === 'GODLIKE' ? 0.58 : (skin.rarity === 'MYTHIC' ? 0.48 : 0.36);
            this.birdMats.body.metalness = skin.metalness;
            this.birdMats.body.roughness = skin.roughness;
            if (bumpMap) this.birdMats.body.bumpMap = bumpMap;
            this.birdMats.body.bumpScale = hasBump ? (skin.bumpType === 'scales' ? 0.052 : 0.026) : 0;

            this.birdMats.belly.color.setHex(skin.belly);
            this.birdMats.belly.metalness = Math.min(0.68, skin.metalness * 0.65);
            this.birdMats.belly.roughness = Math.max(0.12, skin.roughness * 0.9);

            this.birdMats.wing.color.setHex(skin.wing);
            this.birdMats.wing.emissive.setHex(skin.emissive || 0x000000);
            this.birdMats.wing.emissiveIntensity = skin.rarity === 'GODLIKE' ? 0.62 : (skin.rarity === 'MYTHIC' ? 0.52 : 0.38);
            this.birdMats.wing.metalness = skin.metalness;
            this.birdMats.wing.roughness = skin.roughness;
            if (bumpMap) this.birdMats.wing.bumpMap = bumpMap;
            this.birdMats.wing.bumpScale = hasBump ? 0.028 : 0;

            this.birdMats.beak.color.setHex(skin.beak);
            this.birdMats.beak.metalness = Math.min(0.85, skin.metalness * 0.85);
            this.birdMats.beak.roughness = Math.max(0.10, skin.roughness * 0.75);

            if (this.birdMats.iris) {
              this.birdMats.iris.color.setHex(skin.iris || 0x0284c7);
              this.birdMats.iris.emissive.setHex(skin.iris || 0x0284c7);
              this.birdMats.iris.emissiveIntensity = 0.35;
            }
          }

          // Toggle bespoke 3D model preset groups and restore calibrated hitbox-centered baseScale & basePos
          if (this.skinModelGroups) {
            Object.keys(this.skinModelGroups).forEach(k => {
              const grp = this.skinModelGroups[k];
              grp.visible = (k === skin.modelPreset);
              const bs = (grp.userData && grp.userData.baseScale) || 1;
              const bp = (grp.userData && grp.userData.basePos) || { x: 0, y: 0, z: 0 };
              grp.scale.set(bs, bs, bs);
              grp.position.set(bp.x, bp.y, bp.z);
            });
          }

          // Toggle custom 3D wing style attachments
          if (this.wingStyleGroups) {
            Object.keys(this.wingStyleGroups).forEach(k => {
              const pair = this.wingStyleGroups[k];
              const isMatch = !isPokemon && (k === skin.wingStyle);
              pair.left.visible = isMatch;
              pair.right.visible = isMatch;
            });
          }

          if (!skipProfileUpdate) {
            this.updateProfileRecordPills();
          }
        }

        getOrCreatePipeSkinAssets(pipeSkin) {
          if (this.pipeSkinCache[pipeSkin.id]) {
            return this.pipeSkinCache[pipeSkin.id];
          }
          const tex = createPipeSkinTextures(pipeSkin);
          const bodyMat = new THREE.MeshStandardMaterial({
            map: tex,
            roughness: pipeSkin.roughness,
            metalness: pipeSkin.metalness,
            emissive: new THREE.Color(pipeSkin.emissive || 0x000000),
            emissiveIntensity: pipeSkin.rarity === 'GODLIKE' ? 0.65 : (pipeSkin.rarity === 'MYTHIC' ? 0.55 : 0.45),
            bumpMap: tex,
            bumpScale: 0.036
          });

          const isGlowTrim = (
            pipeSkin.trimStyle === 'neon_rings' ||
            pipeSkin.trimStyle === 'halos' ||
            pipeSkin.trimStyle === 'crystals' ||
            pipeSkin.trimStyle === 'laser_matrix' ||
            pipeSkin.trimStyle === 'imperial_crown' ||
            pipeSkin.trimStyle === 'nature_vines' ||
            pipeSkin.trimStyle === 'clockwork_gears' ||
            pipeSkin.trimStyle === 'classic_rim'
          );
          const trimMat = new THREE.MeshStandardMaterial({
            color: pipeSkin.trimColor,
            metalness: isGlowTrim ? 0.92 : Math.max(0.65, pipeSkin.metalness),
            roughness: isGlowTrim ? 0.06 : 0.16,
            emissive: new THREE.Color(pipeSkin.trimColor),
            emissiveIntensity: pipeSkin.trimStyle === 'laser_matrix' ? 0.85 : (isGlowTrim ? 0.62 : 0.42)
          });

          const coreColor = (
            pipeSkin.rarity === 'GODLIKE' ||
            pipeSkin.rarity === 'MYTHIC' ||
            pipeSkin.rarity === 'EPIC' ||
            pipeSkin.rarity === 'RARE'
          )
            ? pipeSkin.trimColor
            : 0x10b981;
          const coreMat = new THREE.MeshBasicMaterial({
            color: coreColor
          });

          const cached = { bodyMat, trimMat, coreMat, pipeSkin };
          this.pipeSkinCache[pipeSkin.id] = cached;
          return cached;
        }

        applyPipeSkin(pipeSkinId, saveToServer = false, force = false, skipProfileUpdate = false) {
          const pipeSkin = PIPE_SKINS.find(p => p.id === pipeSkinId) || PIPE_SKINS[0];
          if (!force && !this.isCosmeticUnlocked(pipeSkin)) return;

          const prevPipeSkinId = this.selectedPipeSkinId;
          this.selectedPipeSkinId = pipeSkin.id;
          try { localStorage.setItem('flappy3d_pipe_skin', pipeSkin.id); } catch (_) {}

          this.applyPipeSkinVisualsOnly(pipeSkin, skipProfileUpdate);

          if (saveToServer) {
            if (this.authToken && this.currentUser) {
              this.persistCosmeticSelectionToServer({
                isPipe: true,
                skinId: pipeSkin.id,
                prevSkinId: prevPipeSkinId,
                itemName: pipeSkin.name
              });
            } else if (this.currentAppView === 'skins') {
              this.showLockerToast(`✅ Equipped ${pipeSkin.name} (Guest Local)`, false);
            }
          }
        }

        applyPipeSkinVisualsOnly(pipeSkin, skipProfileUpdate = false) {
          const prevPipeId = this.currentPipeSkin ? this.currentPipeSkin.id : null;
          this.currentPipeSkin = pipeSkin;
          const pipeLabelEl = document.getElementById('current-pipe-skin-label');
          if (pipeLabelEl) pipeLabelEl.textContent = pipeSkin.name;
          const pipePreviewEmoji = document.getElementById('loadout-pipe-preview-emoji');
          if (pipePreviewEmoji) pipePreviewEmoji.textContent = pipeSkin.emoji || '🟢';
          const pipePreviewBadge = document.getElementById('loadout-pipe-preview-badge');
          if (pipePreviewBadge && pipeSkin.colors && pipeSkin.colors[0]) {
            pipePreviewBadge.style.background = `linear-gradient(135deg, ${pipeSkin.colors[0]}55 0%, ${pipeSkin.colors[0]}22 100%)`;
            pipePreviewBadge.style.borderColor = pipeSkin.colors[0];
          }
          this.activePipeAssets = this.getOrCreatePipeSkinAssets(pipeSkin);

          // Rebuild existing visible pipes in place only when pipe skin or pipe count changed!
          if (this.pipes.length === 0 && typeof this.spawnLobbyPreviewPipes === 'function') {
            this.spawnLobbyPreviewPipes();
          } else if (prevPipeId !== pipeSkin.id) {
            for (let i = 0; i < this.pipes.length; i++) {
              const p = this.pipes[i];
              this.rebuildPipePairVisuals(p);
            }
          }

          if (!skipProfileUpdate) {
            this.updateProfileRecordPills();
          }
        }

        initSettings() {
          const DEFAULT_SETTINGS = {
            graphicsQuality: 'medium',
            theme: 'dark',
            volume: 1.0,
            screenShake: 'full',
            particles: true,
            particleLevel: 'high',
            startSpeeds: { easy: 1.0, medium: 1.0, hard: 1.0, extreme: 1.0 },
            cameraTilt: true,
            showFPS: true,
            showHitbox: false,
            hideCustomBgScenery: false
          };
          this.settings = { ...DEFAULT_SETTINGS, startSpeeds: { ...DEFAULT_SETTINGS.startSpeeds } };
          try {
            const raw = localStorage.getItem('flappy3d_settings');
            if (raw) {
              const parsed = JSON.parse(raw);
              Object.assign(this.settings, parsed);
              if (parsed && parsed.startSpeeds && typeof parsed.startSpeeds === 'object') {
                this.settings.startSpeeds = { ...DEFAULT_SETTINGS.startSpeeds, ...parsed.startSpeeds };
              }
              if (!parsed.particleLevel && typeof parsed.particles === 'boolean') {
                this.settings.particleLevel = parsed.particles ? 'high' : 'off';
              }
            }
          } catch (_) {}

          this.applyGraphicsQuality(this.settings.graphicsQuality);
          this.applyTheme(this.settings.theme);
          this.applyAudioVolume(this.settings.volume);
          this.applyParticleLevel(this.settings.particleLevel || 'high', false);
          this.syncStartSpeedsUI();

          const shakeBtn = document.querySelector(`#setting-shake-segmented [data-shake="${this.settings.screenShake}"]`);
          if (shakeBtn) {
            document.querySelectorAll('#setting-shake-segmented .setting-seg-btn').forEach(b => b.classList.remove('active'));
            shakeBtn.classList.add('active');
          }
          const camCb = document.getElementById('setting-cam-tilt');
          if (camCb) camCb.checked = Boolean(this.settings.cameraTilt);
          const fpsCb = document.getElementById('setting-show-fps');
          if (fpsCb) fpsCb.checked = Boolean(this.settings.showFPS);
          const fpsBadge = document.getElementById('header-fps-badge');
          if (fpsBadge) fpsBadge.style.display = this.settings.showFPS ? 'inline-block' : 'none';
          const hitboxCb = document.getElementById('setting-show-hitbox');
          if (hitboxCb) hitboxCb.checked = Boolean(this.settings.showHitbox);
          if (this.hitboxRingMesh) {
            this.hitboxRingMesh.visible = Boolean(this.settings.showHitbox);
          }
          this.syncHideCustomBgSceneryUI();
          if (typeof this.updateEnvironmentSceneryVisibility === 'function') {
            this.updateEnvironmentSceneryVisibility();
          }
        }

        syncHideCustomBgSceneryUI() {
          const isHidden = Boolean(this.settings && this.settings.hideCustomBgScenery);
          const settingsCb = document.getElementById('setting-hide-custom-bg-scenery');
          if (settingsCb) settingsCb.checked = isHidden;
          const settingsLbl = document.getElementById('setting-hide-custom-bg-scenery-label');
          if (settingsLbl) settingsLbl.textContent = isHidden ? 'Hidden (Full BG)' : 'Off';

          const spotBtn = document.getElementById('btn-bg-toggle-clean-scenery');
          if (spotBtn) {
            spotBtn.classList.toggle('active', isHidden);
            spotBtn.setAttribute('aria-pressed', isHidden ? 'true' : 'false');
            spotBtn.textContent = isHidden ? '✨ Clouds & Terrain: HIDDEN' : '☁️🏔️ Hide Clouds & Terrain: OFF';
          }

          const drawBtn = document.getElementById('btn-draw-hide-scenery');
          if (drawBtn) {
            drawBtn.classList.toggle('active', isHidden);
            drawBtn.setAttribute('aria-pressed', isHidden ? 'true' : 'false');
            drawBtn.textContent = isHidden ? '✨ Clouds & Terrain: HIDDEN' : '☁️ Hide Clouds & Terrain: OFF';
          }
        }

        setHideCustomBgScenery(enabled, shouldSave = true) {
          if (!this.settings) this.settings = {};
          this.settings.hideCustomBgScenery = Boolean(enabled);
          if (shouldSave) this.saveSettings();
          this.syncHideCustomBgSceneryUI();
          if (typeof this.updateEnvironmentSceneryVisibility === 'function') {
            this.updateEnvironmentSceneryVisibility();
          }
          if (this.currentAppView === 'skins' && typeof this.showLockerToast === 'function') {
            this.showLockerToast(
              this.settings.hideCustomBgScenery
                ? '✨ Clouds & terrain hidden for custom backgrounds (full view)!'
                : '☁️🏔️ Clouds & terrain restored.',
              false
            );
          }
        }

        saveSettings() {
          try {
            localStorage.setItem('flappy3d_settings', JSON.stringify(this.settings));
          } catch (_) {}
        }

        applyParticleLevel(level, shouldSave = true) {
          const allowed = ['off', 'low', 'medium', 'high'];
          const clean = allowed.includes(String(level || '').toLowerCase()) ? String(level).toLowerCase() : 'high';
          this.settings.particleLevel = clean;
          this.settings.particles = clean !== 'off';
          if (shouldSave) this.saveSettings();

          document.querySelectorAll('#setting-particles-segmented .setting-seg-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-particles') === clean);
          });
          const descEl = document.getElementById('setting-particles-desc');
          if (descEl) {
            const labels = {
              off: 'Off (0 Particles): Zero particles spawned for maximum clarity & FPS',
              low: 'Low (30%): Minimal subtle score, crash & aura particles',
              medium: 'Medium (65%): Balanced particle bursts & skin trail effects',
              high: 'High (100%): Full score bursts, crash sparks & skin aura trails'
            };
            descEl.textContent = labels[clean] || labels.high;
          }
          if (clean === 'off' && Array.isArray(this.particlePool)) {
            for (let i = 0; i < this.particlePool.length; i++) {
              this.particlePool[i].active = false;
              this.particlePool[i].mesh.visible = false;
            }
          }
        }

        syncStartSpeedsUI() {
          if (!this.settings.startSpeeds || typeof this.settings.startSpeeds !== 'object') {
            this.settings.startSpeeds = { easy: 1.0, medium: 1.0, hard: 1.0, extreme: 1.0 };
          }
          ['easy', 'medium', 'hard', 'extreme'].forEach((mode) => {
            const val = (typeof window.normalizeStartSpeedMult === 'function')
              ? window.normalizeStartSpeedMult(this.settings.startSpeeds[mode])
              : Math.max(1.0, Math.min(2.0, Math.round((Number(this.settings.startSpeeds[mode]) || 1.0) * 10) / 10));
            this.settings.startSpeeds[mode] = val;
            const slider = document.getElementById(`setting-start-speed-${mode}`);
            const label = document.getElementById(`start-speed-val-${mode}`);
            if (slider) slider.value = val.toFixed(1);
            if (label) label.textContent = `${val.toFixed(1)}x`;
          });
        }

        setModeStartSpeed(mode, rawVal) {
          if (!['easy', 'medium', 'hard', 'extreme'].includes(mode)) return;
          if (!this.settings.startSpeeds) {
            this.settings.startSpeeds = { easy: 1.0, medium: 1.0, hard: 1.0, extreme: 1.0 };
          }
          const clean = (typeof window.normalizeStartSpeedMult === 'function')
            ? window.normalizeStartSpeedMult(rawVal)
            : Math.max(1.0, Math.min(2.0, Math.round((Number(rawVal) || 1.0) * 10) / 10));
          this.settings.startSpeeds[mode] = clean;
          this.saveSettings();
          this.syncStartSpeedsUI();
        }

        applyGraphicsQuality(quality) {
          this.settings.graphicsQuality = quality;
          this._autoPerfTier = 0;
          this._lowFpsStreak = 0;
          this.saveSettings();

          const isLow = quality === 'low';
          const isMed = quality === 'medium';
          const isHigh = quality === 'high';
          const isUltra = quality === 'ultra';

          if (this.renderer) {
            if (isLow) {
              this.renderer.shadowMap.enabled = false;
              this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
              if (this.dirLight) this.dirLight.castShadow = false;
            } else if (isMed) {
              this.renderer.shadowMap.enabled = true;
              this.renderer.shadowMap.type = THREE.BasicShadowMap;
              if (this.dirLight) {
                this.dirLight.castShadow = true;
                this.dirLight.shadow.mapSize.width = 1024;
                this.dirLight.shadow.mapSize.height = 1024;
              }
              this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
            } else if (isHigh) {
              this.renderer.shadowMap.enabled = true;
              this.renderer.shadowMap.type = THREE.PCFShadowMap;
              if (this.dirLight) {
                this.dirLight.castShadow = true;
                this.dirLight.shadow.mapSize.width = 1024;
                this.dirLight.shadow.mapSize.height = 1024;
              }
              this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
            } else if (isUltra) {
              this.renderer.shadowMap.enabled = true;
              this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
              if (this.dirLight) {
                this.dirLight.castShadow = true;
                this.dirLight.shadow.mapSize.width = 2048;
                this.dirLight.shadow.mapSize.height = 2048;
              }
              this.renderer.setPixelRatio(window.devicePixelRatio || 1);
            }
          }

          document.querySelectorAll('#setting-gfx-segmented .setting-seg-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-gfx') === quality);
          });
          const descEl = document.getElementById('setting-gfx-desc');
          if (descEl) {
            descEl.textContent = isLow
              ? 'Low: Max FPS, Shadows Disabled, 1.0x Screen Resolution'
              : (isMed
                ? 'Medium: 1024 Shadows, 1.25x Balanced Resolution'
                : (isHigh
                  ? 'High: 1024 PCF Shadows, 1.5x Resolution & Particle Effects'
                  : 'Ultra: 2048 Soft Shadows, Full Native Screen Pixel Ratio (120FPS+)'));
          }
        }

        applyTheme(themeName) {
          if (themeName === 'retro') themeName = 'cyber';
          this.settings.theme = themeName;
          this.saveSettings();

          document.documentElement.className = 'theme-' + themeName;
          document.body.className = (document.body.className || '')
            .replace(/\btheme-[a-z0-9_-]+\b/g, '')
            .trim() + ' theme-' + themeName;

          const themeIconEl = document.getElementById('theme-icon');
          if (themeIconEl) {
            themeIconEl.textContent = themeName === 'light' ? '☀️' : (themeName === 'cyber' ? '👾' : '🌙');
          }

          document.querySelectorAll('#setting-theme-segmented .setting-seg-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-thm') === themeName);
          });

          // Harmonize 3D WebGL sky & atmosphere fog with the active color scheme
          if (this.renderer && this.scene && this.scene.fog) {
            if (themeName === 'light') {
              this.renderer.setClearColor(0x7dd3fc, 1);
              this.scene.fog.color.setHex(0x93e1fa);
            } else if (themeName === 'cyber') {
              this.renderer.setClearColor(0x1e1136, 1);
              this.scene.fog.color.setHex(0x2e1065);
            } else {
              this.renderer.setClearColor(0x3898d8, 1);
              this.scene.fog.color.setHex(0x5bb8e8);
            }
            if (this.currentBackgroundSkin && this.currentBackgroundSkin.id !== 'bg_classic' && typeof this.applyBackgroundVisualsOnly === 'function') {
              this.applyBackgroundVisualsOnly(this.currentBackgroundSkin);
            }
          }

          // Re-render only currently active views so theme switches/boot stay instant
          if (this.currentAppView === 'stats' && typeof this.renderStatsMenu === 'function') {
            this.renderStatsMenu();
          }
          if (typeof this.renderLeaderboard === 'function') {
            this.renderLeaderboard();
          }
          if (this.currentAppView === 'skins' && typeof this.renderAllCosmeticGrids === 'function') {
            this.renderAllCosmeticGrids();
          }
        }

        applyAudioVolume(vol) {
          this.settings.volume = Math.max(0, Math.min(1, Number(vol)));
          this.saveSettings();
          const slider = document.getElementById('setting-vol-slider');
          if (slider) slider.value = String(Math.round(this.settings.volume * 100));
          const text = document.getElementById('setting-vol-text');
          if (text) text.textContent = Math.round(this.settings.volume * 100) + '%';
        }

        switchView(viewName) {
          this.currentAppView = viewName;

          // 1. If currently on Game Over screen, dismiss it immediately so requested view can pop up
          const gameoverScreen = document.getElementById('gameover-screen');
          if (gameoverScreen && gameoverScreen.classList.contains('active')) {
            gameoverScreen.classList.remove('active');
          }

          // 2. Ensure start-screen hub container is active and visible
          const startScreen = document.getElementById('start-screen');
          if (startScreen && !startScreen.classList.contains('active')) {
            startScreen.classList.add('active');
          }

          // 3. Ensure in-game classes are stripped and top navigation bar is fully visible
          document.body.classList.remove('in-game');
          const topBarEl = document.getElementById('top-app-bar');
          if (topBarEl) {
            topBarEl.classList.remove('in-game');
            if (topBarEl.style) {
              if (typeof topBarEl.style.removeProperty === 'function') topBarEl.style.removeProperty('display');
              else topBarEl.style.display = '';
            }
          }

          // 4. If coming from GAMEOVER state, reset 3D world to clean start state
          if (this.state === GAME_STATE.GAMEOVER) {
            this.state = GAME_STATE.START;
            if (typeof this.spawnLobbyPreviewPipes === 'function') {
              this.spawnLobbyPreviewPipes();
            }
            if (this.birdGroup) {
              this.simBirdY = CONFIG.birdStartY;
              this.prevBirdY = CONFIG.birdStartY;
              this.birdGroup.position.set(CONFIG.birdX, CONFIG.birdStartY, 0);
              this.birdGroup.rotation.set(0, 0, 0);
              if (this.birdMeshGroup) {
                this.birdMeshGroup.rotation.set(0, 0, 0);
              }
            }
            if (typeof this.updateProfileRecordPills === 'function') {
              this.updateProfileRecordPills();
            }
          }

          // 5. Update top navigation dock tabs
          document.querySelectorAll('#main-nav-dock .dock-tab').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
          });

          // 6. Switch active view panel
          const views = {
            lobby: document.getElementById('view-lobby'),
            duels: document.getElementById('view-duels'),
            skins: document.getElementById('view-skins'),
            leaderboard: document.getElementById('view-leaderboard'),
            stats: document.getElementById('view-stats'),
            settings: document.getElementById('view-settings'),
            account: document.getElementById('view-account')
          };

          Object.keys(views).forEach(k => {
            if (views[k]) {
              views[k].classList.toggle('active-view', k === viewName);
            }
          });

          if (typeof this.updatePiratePassBanners === 'function') {
            this.updatePiratePassBanners();
          }
          if (viewName === 'lobby') {
            if (typeof this.checkAndTriggerPendingPirateAnimation === 'function') {
              this.checkAndTriggerPendingPirateAnimation();
            }
          } else if (viewName === 'skins') {
            if (this.currentLockerTab === 'pipes') {
              this.renderPipeSkinsGrid();
            } else if (this.currentLockerTab === 'bg' && typeof this.renderBgSkinsGrid === 'function') {
              this.renderBgSkinsGrid();
            } else {
              this.renderBirdSkinsGrid();
            }
          } else if (viewName === 'leaderboard') {
            if (this._dirtyLobbyLb) {
              this.renderLeaderboard();
            }
            if (!this._lastLeaderboardFetchAt || (Date.now() - this._lastLeaderboardFetchAt > 20000)) {
              this.fetchLeaderboards(this.lbShowAllPlayers);
            }
            if (typeof this.updateLeaderboardUniqueToggleUI === 'function') {
              this.updateLeaderboardUniqueToggleUI();
            }
          } else if (viewName === 'stats') {
            this.renderStatsMenu();
          } else if (viewName === 'duels') {
            if (typeof this.activateDuelTab === 'function') {
              this.activateDuelTab('join', false);
            }
            if (typeof this.renderDuelCasesShop === 'function') {
              this.renderDuelCasesShop();
            }
          } else if (viewName === 'account') {
            this.updateProfileRecordPills();
          }
        }

        toggleProfileModal(forceOpen) {
          const modal = document.getElementById('profile-modal');
          if (!modal) return;
          const isAct = modal.classList.contains('active');
          const target = typeof forceOpen === 'boolean' ? forceOpen : !isAct;
          modal.classList.toggle('active', target);
        }

        toggleFullscreen() {
          if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(() => {});
          } else {
            if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          }
        }

        toggleChangelogModal() {}
        initChangelog() {}

        // ------------------------------------------------------------------------
        // LIVE USER DATA & SKIN SYNC (INSTANT UPDATES FROM DATABASE PANEL)
        // ------------------------------------------------------------------------
        applyLiveUserSync(userSync) {
          if (!userSync || !this.currentUser) return;
          if (userSync.username && this.currentUser.username && userSync.username.toLowerCase() !== this.currentUser.username.toLowerCase()) {
            return;
          }

          let hasVisualChanges = false;
          let hasGridChanges = false;

          // 1. Sync granted skins
          if (Array.isArray(userSync.grantedSkins)) {
            const oldG = JSON.stringify(this.currentUser.grantedSkins || []);
            const newG = JSON.stringify(userSync.grantedSkins);
            if (oldG !== newG) {
              this.currentUser.grantedSkins = [...userSync.grantedSkins];
              hasGridChanges = true;
            }
          }

          // 1.75. Sync 7-day Pirate Shop Token status
          if (typeof userSync.pirateTokenExpiresAt === 'number') {
            const oldExp = Number(this.currentUser.pirateTokenExpiresAt) || 0;
            if (oldExp !== userSync.pirateTokenExpiresAt) {
              this.currentUser.pirateTokenExpiresAt = userSync.pirateTokenExpiresAt;
              this.currentUser.pirateTokenActive = userSync.pirateTokenExpiresAt > Date.now();
              hasGridChanges = true;
            }
          }
          if (typeof userSync.pirateTokenCount === 'number') {
            this.currentUser.pirateTokenCount = userSync.pirateTokenCount;
          }
          if (userSync.pirateTokenLastDifficulty) {
            this.currentUser.pirateTokenLastDifficulty = userSync.pirateTokenLastDifficulty;
          }
          if (typeof userSync.pirateTokenLastOddsDenom === 'number' && userSync.pirateTokenLastOddsDenom > 0) {
            this.currentUser.pirateTokenLastOddsDenom = userSync.pirateTokenLastOddsDenom;
          }
          if (userSync.pirateTokenPendingAnimation) {
            this.currentUser.pirateTokenPendingAnimation = true;
          }
          if (typeof this.updatePiratePassBanners === 'function') {
            this.updatePiratePassBanners();
          }
          if (this.currentUser.pirateTokenPendingAnimation && typeof this.checkAndTriggerPendingPirateAnimation === 'function') {
            this.checkAndTriggerPendingPirateAnimation();
          }

          // 1.5. Sync unlocked background skins from Case Shop or Admin grants
          if (Array.isArray(userSync.unlockedBackgrounds)) {
            const oldBgs = JSON.stringify(this.currentUser.unlockedBackgrounds || []);
            const newBgs = JSON.stringify(userSync.unlockedBackgrounds);
            if (oldBgs !== newBgs) {
              this.currentUser.unlockedBackgrounds = [...userSync.unlockedBackgrounds];
              hasGridChanges = true;
              if (typeof this.renderDuelCasesShop === 'function') {
                this.renderDuelCasesShop();
              }
            }
          }

          if (typeof userSync.customBgUpdatedAt === 'number' &&
              userSync.customBgUpdatedAt > (Number(this.currentUser.customBgUpdatedAt) || 0) &&
              this.authToken) {
            this.currentUser.customBgUpdatedAt = userSync.customBgUpdatedAt;
            this.apiRequest('/api/user/background-media')
              .then((res) => {
                if (!this.currentUser || !res) return;
                this.currentUser.customBackgroundImage = res.customBackgroundImage || null;
                this.currentUser.customBackgroundVideo = res.customBackgroundVideo || null;
                this.currentUser.customBackgroundDrawing = res.customBackgroundDrawing || null;
                if (this.currentBackgroundSkin && (this.currentBackgroundSkin.id === 'bg_custom_image' || this.currentBackgroundSkin.id === 'bg_custom_video' || this.currentBackgroundSkin.id === 'bg_custom_draw') && typeof this.applyBackgroundVisualsOnly === 'function') {
                  this.applyBackgroundVisualsOnly(this.currentBackgroundSkin);
                }
                if (this.currentAppView === 'skins' && this.currentLockerTab === 'bg') {
                  this.renderBgSkinsGrid();
                }
              })
              .catch(() => {});
          }

          // 2. Sync admin locked skins & earned/live Leaderboard Champion skins
          if (Array.isArray(userSync.adminLockedSkins)) {
            const oldL = JSON.stringify(this.currentUser.adminLockedSkins || []);
            const newL = JSON.stringify(userSync.adminLockedSkins);
            if (oldL !== newL) {
              this.currentUser.adminLockedSkins = [...userSync.adminLockedSkins];
              hasGridChanges = true;
            }
          }
          if (Array.isArray(userSync.unlockedLeaderboardSkins)) {
            const oldLb = JSON.stringify(this.currentUser.unlockedLeaderboardSkins || []);
            const newLb = JSON.stringify(userSync.unlockedLeaderboardSkins);
            if (oldLb !== newLb) {
              this.currentUser.unlockedLeaderboardSkins = [...userSync.unlockedLeaderboardSkins];
              hasGridChanges = true;
            }
          }
          if (Array.isArray(userSync.activeAllTimeLbSkins)) {
            const oldAll = JSON.stringify(this.currentUser.activeAllTimeLbSkins || []);
            const newAll = JSON.stringify(userSync.activeAllTimeLbSkins);
            if (oldAll !== newAll) {
              this.currentUser.activeAllTimeLbSkins = [...userSync.activeAllTimeLbSkins];
              hasGridChanges = true;
              this.validateAndReconcileEquippedSkins();
            }
          }

          // 2.5. Sync unlocked quest IDs from other devices/sessions (monotonically add only)
          if (Array.isArray(userSync.unlockedQuestIds) && this.trollQuests) {
            if (!this.trollQuests.unlockedIds || typeof this.trollQuests.unlockedIds !== 'object') {
              this.trollQuests.unlockedIds = {};
            }
            let questAdded = false;
            userSync.unlockedQuestIds.forEach((qid) => {
              if (typeof qid === 'string' && qid && !this.trollQuests.unlockedIds[qid]) {
                this.trollQuests.unlockedIds[qid] = true;
                questAdded = true;
              }
            });
            if (questAdded) {
              this.saveTrollQuests();
              hasGridChanges = true;
            }
          }

          // 3. Sync player records without ever letting a stale /api/chat poll overwrite a newer saved record
          const srvRecVer = (typeof userSync.recordsVersion === 'number' && Number.isFinite(userSync.recordsVersion))
            ? userSync.recordsVersion
            : null;
          const localRecVer = Number(this._localRecordsVersion) || 0;
          const isStaleRecSync = srvRecVer !== null && srvRecVer < localRecVer;
          const recentRunGrace = Boolean(this._lastRunFinishAt && (Date.now() - this._lastRunFinishAt < 6000));
          if (userSync.records && typeof userSync.records === 'object' && !isStaleRecSync && !recentRunGrace) {
            const oldR = JSON.stringify(this.currentUser.records || {});
            const newR = JSON.stringify(userSync.records);
            if (oldR !== newR) {
              this.currentUser.records = { ...userSync.records };
              this.localRecords = {
                easy: Number(userSync.records.easy) || 0,
                medium: Number(userSync.records.medium) || 0,
                hard: Number(userSync.records.hard) || 0,
                extreme: Number(userSync.records.extreme) || 0
              };
              this.saveLocalRecords();
              hasGridChanges = true;
            }
            if (srvRecVer !== null && srvRecVer > localRecVer) {
              this._localRecordsVersion = srvRecVer;
            }
          }

          // 3.5. Sync Duel Coins & Elo
          if (typeof userSync.duelCoins === 'number') {
            const roundedCoins = Math.round(userSync.duelCoins);
            if (this.currentUser.duelCoins !== roundedCoins) {
              this.currentUser.duelCoins = roundedCoins;
              if (this.myDuelStats) this.myDuelStats.duelCoins = roundedCoins;
              if (typeof this.updateDuelShopCoinsUI === 'function') {
                this.updateDuelShopCoinsUI(roundedCoins);
              }
              if (typeof this.renderDuelCasesShop === 'function') {
                this.renderDuelCasesShop();
              }
            }
          }
          if (typeof userSync.duelElo === 'number') {
            this.currentUser.duelElo = userSync.duelElo;
          }
          if (typeof userSync.duel2v2Elo === 'number') {
            this.currentUser.duel2v2Elo = userSync.duel2v2Elo;
          }
          if (typeof userSync.extremeAccessGranted === 'boolean') {
            const prevGrant = Boolean(this.currentUser.extremeAccessGranted);
            this.currentUser.extremeAccessGranted = userSync.extremeAccessGranted;
            this.currentUser.extremeUnlocked = Boolean(userSync.extremeUnlocked);
            if (prevGrant !== userSync.extremeAccessGranted && typeof this.updateExtremeUnlockUI === 'function') {
              this.updateExtremeUnlockUI();
            }
          }

          // 4-6. Sync equipped bird, pipe & background skins cleanly without reverting player's own recent choices
          const srvCosmeticsVer = (typeof userSync.cosmeticsVersion === 'number' && Number.isFinite(userSync.cosmeticsVersion))
            ? userSync.cosmeticsVersion
            : null;
          const localCosmeticsVer = typeof this._cosmeticsVersion === 'number' ? this._cosmeticsVersion : 0;
          const isStaleCosmeticsSync = srvCosmeticsVer !== null && srvCosmeticsVer < localCosmeticsVer;
          const isNewerCosmeticsFromServer = srvCosmeticsVer !== null && srvCosmeticsVer > localCosmeticsVer;

          if (!isStaleCosmeticsSync) {
            const targetBirdSkin = userSync.selectedSkin || 'classic';
            const birdInFlight = Boolean(this._pendingBirdSkinSave);
            const birdRecentGrace = (Date.now() - (this._lastLocalBirdSkinChangeAt || 0)) < 6000;
            const allowBirdApply = !birdInFlight && (isNewerCosmeticsFromServer || !birdRecentGrace || targetBirdSkin === this.selectedSkinId);
            if (allowBirdApply && (this.currentUser.selectedSkin !== targetBirdSkin || this.selectedSkinId !== targetBirdSkin)) {
              this.currentUser.selectedSkin = targetBirdSkin;
              this.selectedSkinId = targetBirdSkin;
              this.previewSkinId = null;
              try { localStorage.setItem('flappy3d_skin', targetBirdSkin); } catch (_) {}
              this.applySkin(targetBirdSkin, false, true, true);
              hasVisualChanges = true;
              hasGridChanges = true;
            }

            const targetPipeSkin = userSync.selectedPipeSkin || 'classic_pipe';
            const pipeInFlight = Boolean(this._pendingPipeSkinSave);
            const pipeRecentGrace = (Date.now() - (this._lastLocalPipeSkinChangeAt || 0)) < 6000;
            const allowPipeApply = !pipeInFlight && (isNewerCosmeticsFromServer || !pipeRecentGrace || targetPipeSkin === this.selectedPipeSkinId);
            if (allowPipeApply && (this.currentUser.selectedPipeSkin !== targetPipeSkin || this.selectedPipeSkinId !== targetPipeSkin)) {
              this.currentUser.selectedPipeSkin = targetPipeSkin;
              this.selectedPipeSkinId = targetPipeSkin;
              this.previewPipeSkinId = null;
              try { localStorage.setItem('flappy3d_pipe_skin', targetPipeSkin); } catch (_) {}
              this.applyPipeSkin(targetPipeSkin, false, true, true);
              hasVisualChanges = true;
              hasGridChanges = true;
            }

            const targetBgSkin = userSync.selectedBackground || 'bg_classic';
            const bgInFlight = Boolean(this._pendingBgSkinSave);
            const bgRecentGrace = (Date.now() - (this._lastLocalBgSkinChangeAt || 0)) < 6000;
            const allowBgApply = !bgInFlight && (isNewerCosmeticsFromServer || !bgRecentGrace || targetBgSkin === this.selectedBackgroundId);
            if (allowBgApply && (this.currentUser.selectedBackground !== targetBgSkin || this.selectedBackgroundId !== targetBgSkin)) {
              this.currentUser.selectedBackground = targetBgSkin;
              this.selectedBackgroundId = targetBgSkin;
              this.previewBgSkinId = null;
              try { localStorage.setItem('flappy3d_background_skin', targetBgSkin); } catch (_) {}
              if (typeof this.applyBackgroundSkin === 'function') {
                this.applyBackgroundSkin(targetBgSkin, false, true, true);
              }
              hasVisualChanges = true;
              hasGridChanges = true;
            }

            if (isNewerCosmeticsFromServer && !birdInFlight && !pipeInFlight && !bgInFlight) {
              this._cosmeticsVersion = srvCosmeticsVer;
            }
          }

          if (hasGridChanges || hasVisualChanges) {
            // Never rebuild heavy DOM grids while the player is actively flying a round!
            if (this.state === GAME_STATE.PLAYING) {
              this._pendingLiveSyncUiRefresh = true;
              return;
            }
            this.updateProfileRecordPills();
            this.updateAllProfilePictures();
            if (typeof this.updatePreviewBanner === 'function') {
              this.updatePreviewBanner();
            }
            if (this.currentAppView === 'skins') {
              if (this.currentLockerTab === 'pipes') {
                this.renderPipeSkinsGrid();
              } else if (this.currentLockerTab === 'bg' && typeof this.renderBgSkinsGrid === 'function') {
                this.renderBgSkinsGrid();
              } else {
                this.renderBirdSkinsGrid();
              }
            } else if (this.currentAppView === 'stats' && typeof this.renderStatsMenu === 'function') {
              this.renderStatsMenu();
            } else if (this.currentAppView === 'leaderboard' && typeof this.renderLeaderboardRewardBanner === 'function') {
              this.renderLeaderboardRewardBanner();
            }
            this.updateHUD();
          }
        }
      }

window.FlappyBirdUIAndProgression = FlappyBirdUIAndProgression;
