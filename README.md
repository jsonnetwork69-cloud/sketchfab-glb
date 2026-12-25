# Sketchfab GLB Grabber

Grabs a Sketchfab model straight from the viewer stream and converts it to a `.glb`.

Model: Factions/Survival Spawn - Red Medieval (200x200) by BreadBuilds
UID: `958f8c410b954637a605c3306a5b15dd`
Output: red_medieval.glb — 151.2 MB, 120 geometries, textures descrambled.

## Run it

Actions tab -> "Grab Sketchfab GLB" -> Run workflow. Give a UID or model URL, get a `.glb` artifact.

The workflow pulls [mysty0/sketchfab_downloader](https://github.com/mysty0/sketchfab_downloader) at run time and patches in the viewer's current static key (extracted live by `.github/scripts/getkey.js`), because Sketchfab rotated the key and the downloader's hardcoded one is stale.
