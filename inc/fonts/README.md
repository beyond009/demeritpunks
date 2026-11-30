`cabin-sketch-bold.woff2` is Cabin Sketch Bold (SIL Open Font License),
subset to the characters the page uses (printable ASCII plus · × – — ‘ ’ “ ” …):

    pyftsubset CabinSketch-Bold.ttf --flavor=woff2 --layout-features='kern,liga' \
      --unicodes="U+0020-007E,U+00B7,U+00D7,U+2013-2014,U+2018-201D,U+2026"

Add code points there before using other characters in the dock or headings.
