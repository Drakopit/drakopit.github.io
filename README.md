# Patrick Faustino Camello · Portfolio

The [portfolio](https://drakopit.github.io/) covers my IAM engineering work at Bradesco and the projects I build in public. The [GameForgeJS portal](https://drakopit.github.io/gameforgejs/) contains the engine, Editor, showcase, demo catalog, and playable example routes.

This site uses plain HTML, CSS, and JavaScript. Open `index.html` locally or serve the repository root with a static HTTP server. The GameForgeJS demos are self-contained static builds under `gameforgejs/demos/<demo-id>/play/`; Online Sandbox is not marked playable because it requires a backend.

## Site map

```text
index.html, portfolio.css, assets/     the portfolio landing page (https://drakopit.github.io/) and its shared stylesheet
gameforgejs/index.html                 GameForgeJS overview
gameforgejs/engine/  editor/  showcase/ portal pages (same header and footer as the demo pages)
gameforgejs/demos/index.html           demo catalog, rendered by catalog.js from demos.json
gameforgejs/demos/<id>/index.html      one route per demo, filled by demo-page.js from demos.json
gameforgejs/demos/<id>/play/           the demo's self-contained static build (its engine copy lives in play/@engine/)
gameforgejs/assets/demos/<id>.jpg|png  catalog and route captures (looked up by demo id)
```

Every page links back to the portfolio (`/`) and to the GameForgeJS overview. To add a demo, add its entry to
`gameforgejs/demos/demos.json`, copy `gameforgejs/demos/demo-template.html.template` to
`gameforgejs/demos/<id>/index.html`, put its build in `play/` and its capture in `gameforgejs/assets/demos/`.
Builds ship runtime files only: no tests, docs, READMEs or source art (`.aseprite`); keep asset licence files.

- [GitHub](https://github.com/Drakopit)
- [LinkedIn](https://www.linkedin.com/in/patrickcamello/)
- [GameForgeJS documentation](https://drakopit.github.io/GameForgeJS/)
- [GameForgeJS engine source](https://github.com/Drakopit/GameForgeJS)
- [Turn-Based Strategy demo source](https://github.com/Drakopit/TBS_GameForgeJS)
- [GameForgeJS Walk Sample source](https://github.com/Drakopit/GameForgeJSWalkSample)
