package static

import "embed"

//go:embed index.html mozgolika.html aurora.html aurora.css blakaut.html blakaut.css rainedev.html rainedev.css rainedev.js app*.js sw.js style.css redesign.css fonts.css themes/*.css fonts/*.woff2 icons/*.png icons/*.svg
var FS embed.FS
