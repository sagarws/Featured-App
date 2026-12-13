# Terminal symbol fallback font

`mc-symbols.woff2`: a subset of **Noto Sans Symbols 2** (SIL Open Font License 1.1, see `OFL.txt`),
inlined into the terminal page by `scripts/build-terminal-html.mjs` as a fallback after the
system monospace font. Android's monospace font lacks symbols Claude Code draws (`⏵⏵`, `⏸`, `✻`…),
which showed as boxes.

Rebuild (fonttools):

    pyftsubset NotoSansSymbols2-Regular.ttf \
      --unicodes="U+2190-21FF,U+2300-23FF,U+25A0-25FF,U+2600-26FF,U+2700-27BF,U+2B00-2BFF" \
      --flavor=woff2 --output-file=mc-symbols.woff2
