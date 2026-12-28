#!/bin/sh
# Descarga CodeMirror y regenera los ficheros de assets/ que no se editan a mano:
#   dump.min.js, CodeMirror/codemirror.{js,min.js,css} y los temas oficiales
# Uso: sh assets/build.sh
set -eu

CODEMIRROR_VERSION=5.65.21
TERSER_VERSION=5.51.4

# Los modos con dependencias van después de los modos que usan
MODES="xml javascript css clike htmlmixed php sql clojure coffeescript diff ecl erlang go groovy haskell haxe
htmlembedded jinja2 lua markdown gfm mllike ntriples pascal perl pig properties python r rpm stex rst ruby rust
scheme shell smalltalk smarty sparql tiddlywiki tiki vb vbscript velocity verilog xquery yaml"
THEMES="cobalt eclipse elegant monokai neat night rubyblue"

ASSETS=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

cd "$TMP"
npm install --silent --no-audit --no-fund --ignore-scripts \
    "codemirror@$CODEMIRROR_VERSION" "terser@$TERSER_VERSION"
CM=node_modules/codemirror

# CodeMirror: núcleo, complementos y modos en un solo fichero
{
    cat "$CM/lib/codemirror.js"
    for addon in edit/matchbrackets mode/overlay mode/simple mode/multiplex; do
        echo; cat "$CM/addon/$addon.js"
    done
    for mode in $MODES; do
        echo; cat "$CM/mode/$mode/$mode.js"
    done
} > "$ASSETS/CodeMirror/codemirror.js"
cp "$CM/lib/codemirror.css" "$ASSETS/CodeMirror/codemirror.css"
for theme in $THEMES; do
    cp "$CM/theme/$theme.css" "$ASSETS/CodeMirror/theme/$theme.css"
done

# Versiones minimizadas
node_modules/.bin/terser "$ASSETS/CodeMirror/codemirror.js" -c -m --comments '/license|copyright/i' -o "$ASSETS/CodeMirror/codemirror.min.js"
node_modules/.bin/terser "$ASSETS/dump.js" -c -m -o "$ASSETS/dump.min.js"
