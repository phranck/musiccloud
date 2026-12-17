# Social preview assets

The worker embeds the musiccloud wordmark from the public site. To refresh it from the repository root, run

```sh
rsvg-convert --export-id musiccloud-logo1 -w 656 apps/frontend/public/img/musiccloud-banner-very-small.svg > apps/backend/assets/social-wordmark.png
```

The preview uses the bold face from the frontend's installed `@fontsource/roboto-condensed` 5.2.8. The original genre font contains only the Latin subset. The preview font combines all seven subsets, distributed with the [copyright and SIL Open Font License](fonts/RobotoCondensed-OFL.txt). To regenerate it, run this with FontTools from the repository root.

```python
from pathlib import Path
from fontTools.merge import Merger

source = Path("apps/frontend/node_modules/@fontsource/roboto-condensed/files")
scripts = ["latin", "latin-ext", "cyrillic", "cyrillic-ext", "greek", "greek-ext", "vietnamese"]
font = Merger().merge([str(source / f"roboto-condensed-{script}-700-normal.woff") for script in scripts])
font.flavor = "woff"
font.recalcTimestamp = False
font.save("apps/backend/assets/fonts/RobotoCondensed-Preview.woff")
```
