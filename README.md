# Neon Spiral Drop

A small one-finger arcade game: rotate a neon tower, drop the ball through
gaps, bounce on safe discs, smash amber breakable discs, avoid striped red —
and reach the gold ring.

- **3 modes:** Levels (seeded layouts you can master) • **Daily** tower (same for everyone that day) • **Endless** (depth score, procedurally generated)
- **Twist:** pass 3+ discs without landing to charge a **FIREBALL** that smashes one red danger disc (+50)
- **Rewards:** coins on discs, ball skins unlocked by reaching levels, shareable results
- **Controls:** drag (mouse/finger) • `←` `→` or `A` / `D` • `P` pause • `R` restart
- **Tech:** HTML + CSS + Canvas 2D, zero dependencies, no backend. Progress/coins/skins saved in the browser (`localStorage`, with an in-memory fallback for blocked-storage iframes).

> Note: the old Node leaderboard backend was removed on purpose — web portals
> (CrazyGames/Playgama) provide their own ads, accounts and leaderboards, and a
> self-hosted leaderboard added crash/cheating/hosting problems for no benefit.

## Run locally

```bash
python3 -m http.server 3000   # then open http://localhost:3000
```

Or just open `index.html` in a browser (works fully offline).

## Publish free (no Play Store needed)

| Channel | What it is | Reality check |
|---|---|---|
| GitHub Pages / Netlify | Free hosting of these static files | Hosting only — zero discovery. `*.github.io` addresses are not great for ads. |
| itch.io | Portfolio + feedback | Free and open; allow non-obtrusive ads, but little traffic unless you promote. |
| CrazyGames | Biggest chance of foreign players | Basic Launch: SDK optional, **no monetization**. Scored on play time, Day-1 retention, conversion, CTR. Full Launch (SDK + revenue share) only for games that perform. |
| Playgama | Portal that handles ads for you | Revenue share (70% up to $1,000), $100 payout threshold. |
| YouTube Shorts / Reels + WhatsApp/Telegram | Free promotion | Short gameplay clips + share-your-score text. Mostly brings nearby-region users; portals bring the world. |

AdMob note: AdMob/Unity Ads/AppLovin serve **mobile-app** inventory, not browser
games. Web games monetize through portal ads or AdSense, usually after passing
a portal's performance gate — expect $0 income until then, and a $100/€100
payout threshold after that.

## Roadmap after playtesting

1. Watch where real players quit in the first 30 seconds; fix that one thing.
2. If Day-1 return is weak after 2 weeks on portals, stop and move this game's
   lessons (twist, daily mode, juice) into the next/best game instead.
3. Native app: wrap with Capacitor when the web version proves itself.

## Android APK (Capacitor, with AdMob)

The Android project lives in `android/` (web assets are copied to `www/` by the build).

```bash
npm install
cp index.html style.css game.js ads.js www/   # www/ is gitignored build output
npx cap sync android
cd android && ./gradlew assembleDebug        # -> app/build/outputs/apk/debug/app-debug.apk
```

- Ads are wired through a small native plugin (`AdMobPlugin.java`): banner on menus,
  interstitial on game-over / level-clear (max 1 per minute), no-op on the web.
- The committed IDs are Google's **test** IDs. Before earning real money, create an
  AdMob account, replace the App ID in `AndroidManifest.xml` and the unit IDs in
  `AdMobPlugin.java` with your real ones. Ads work in a sideloaded APK too —
  the Play Store is not required for AdMob to serve ads.
- Release builds for the Play Store need your own signing keystore (keep it private).
