# Offbeat

A minimalist world-map country guessing game that runs entirely in the browser — no build step, no server, no dependencies.

## Game modes

- **Niche Picker** – answer prompts ("a country that borders…", "with a star on its flag…", "once in the Roman Empire…") with any valid country. The less-visited its Wikipedia page, the higher your score. Combo multipliers stack on top.
- **Neighbours** – pick any country to start, then keep naming countries that border your growing territory until all 201 are filled in.
- **Explore** – name countries in any order. Each one takes the next colour of the rainbow (red → purple), and the very last country turns white.

Overseas territories and island colonies (Puerto Rico, Guam, Greenland, the Falklands…) light up with their sovereign country in every mode.

## Run it locally

The game loads its map data with `fetch`, so open it through a local web server rather than double-clicking `index.html`:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Publish on GitHub Pages

1. Create a new repository on GitHub and push these files to the `main` branch (the files should sit at the repository root, next to this README).
2. Open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select **main** and the **/ (root)** folder, then **Save**.
4. After a minute or so the game is live at `https://<your-username>.github.io/<repository-name>/`.

All paths in the project are relative, so it works from that sub-folder URL as well as from a custom domain. The empty `.nojekyll` file tells GitHub Pages to serve the files as they are.

## Project layout

```
index.html            page shell, About / game-mode sheets
style.css             theme and animations
app.js                map, UI, animations and the three game modes
logic.js              answer matching, prompt definitions, scoring, combos
sfx.js                sound effects (embedded audio)
data/game.json        country shapes (Natural Earth), names and Wikipedia pageviews
data/neighbours.json  neighbour graph used by Neighbours mode
```

Progress (score, streaks, and each mode's current game) is stored in the browser's `localStorage`.

## Data and credits

- Map shapes: [Natural Earth](https://www.naturalearthdata.com/) 1:10m Admin 0 – Countries (public domain), simplified and re-projected (Natural Earth / Savric).
- Country list: Wikipedia's *List of sovereign states*.
- Rarity scores: English Wikipedia article pageviews, Nov 2025 – Oct 2026 (Wikimedia pageviews API).
- Neighbours are computed from the map shapes (land borders, plus a few well-known sea crossings and nearby islands); see the About sheet in the game for the exact rules.
- Sound effects: a mix of a sound library and custom recordings.

Pick a licence for the code before making the repository public (for example MIT) and add a `LICENSE` file.
