@echo off
title Recover Lost Records and Skins from Old Render Server to Cloudflare
echo ============================================================
echo   Recovering Lost Records, Runs, Coins and Skins
echo   Old Render + Local Backup  ---^>  Cloudflare Server
echo ============================================================
node scripts/recover-from-render.js
pause