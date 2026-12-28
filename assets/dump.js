(() => {
    "use strict";

    //Nombres de lenguaje que en CodeMirror 5 han pasado a ser variantes de otro modo
    const languageModes = {
        php: 'text/x-php',
        mysql: 'text/x-mysql',
        plsql: 'text/x-plsql',
        less: 'text/x-less',
        ocaml: 'text/x-ocaml',
        changes: 'rpm-changes',
        spec: 'rpm-spec'
    };

    const ANIMATION = {duration: 200, easing: 'ease-in-out'};

    const AUTO_OPEN_CHILDREN = 20; //Un dump con más elementos empieza cerrado
    const AUTO_OPEN_DUMPS = 5; //En una página con más dumps, p.ej. la de los logs, empiezan todos cerrados

    let codemirrorLoading; //Promesa de carga de CodeMirror, compartida por todos los dumps

    /**
     * @param {string|Element|ArrayLike<Element>} elements Selector, elemento o lista de elementos
     * @param {{static_url: string}} settings
     */
    window.init_dump = (elements, settings) => {
        const run = () => {
            const list = typeof elements === 'string' ? document.querySelectorAll(elements) :
                (elements instanceof Element ? [elements] : elements);
            Array.from(list).forEach(element => {
                initialize(element, settings);
            });
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', run);
        } else {
            run();
        }
    };

    function initialize(dump, settings) {
        if (dump.dumpSettings) {
            return;
        }
        dump.dumpSettings = settings;

        if (dump.classList.contains('dump')) {
            initNodes(dump);
            initStringViewer(dump);
            initTools(dump);

            if (document.querySelectorAll('.dump').length <= AUTO_OPEN_DUMPS) {
                openSmallNodes(dump);
            }
        }

        //Load code viewer
        initSourceCodeViewer(dump);
    }

    function createDiv(className) {
        const element = document.createElement('div');
        element.className = className;
        return element;
    }

    function createButton(className, text, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `dump-button ${className}`;
        button.textContent = text;
        button.addEventListener('click', onClick);
        return button;
    }

    function setTitle(button, title) {
        button.title = title;
        button.setAttribute('aria-label', title);
    }

    function isVisible(element) {
        return element.getClientRects().length > 0;
    }

    function fade(element, from, to, onFinish) {
        element.style.opacity = to;
        element.animate([{opacity: from}, {opacity: to}], ANIMATION).onfinish = onFinish;
    }

    //Al terminar, una animación pendiente dejaría el elemento en su estado anterior
    function cancelAnimations(element) {
        element.getAnimations().forEach(animation => {
            animation.cancel();
        });
    }

    //Mostrar u ocultar un elemento haciéndolo crecer o encoger desde su esquina superior izquierda
    function animateSize(element, show, onFinish) {
        cancelAnimations(element);
        element.style.display = 'block';

        const style = getComputedStyle(element);
        const closed = {width: 0, height: 0, marginLeft: 0, paddingTop: 0, paddingBottom: 0, opacity: 0, overflow: 'hidden'};
        const opened = {
            width: style.width,
            height: style.height,
            marginLeft: style.marginLeft,
            paddingTop: style.paddingTop,
            paddingBottom: style.paddingBottom,
            opacity: 1,
            overflow: 'hidden'
        };

        element.animate(show ? [closed, opened] : [opened, closed], ANIMATION).onfinish = () => {
            element.style.display = show ? 'block' : 'none';
            onFinish();
        };
    }

    function onSingleDoubleClick(element, singleClickCallback, doubleClickCallback, timeout) {
        let clicks = 0;
        element.addEventListener('click', () => {
            clicks++;
            if (clicks === 1) {
                setTimeout(() => {
                    if (clicks === 1) {
                        singleClickCallback();
                    } else {
                        doubleClickCallback();
                    }
                    clicks = 0;
                }, timeout);
            }
        });
    }

    /* Nodos: <li class="dump-node"> con una cabecera y, si tiene contenido, una lista. Los elementos de la lista son otros
       nodos, o bloques de texto o código */

    function isNode(li) {
        return li.classList.contains('dump-node');
    }

    function getLabel(node) {
        return node.querySelector('.dump-label');
    }

    function getList(node) {
        return node.querySelector(':scope > .dump-list');
    }

    function getChildren(node) {
        return Array.from(getList(node)?.children ?? []);
    }

    function getRootNodes(dump) {
        return Array.from(dump.querySelectorAll(':scope > .dump-list > .dump-node'));
    }

    //Nodos que se pueden abrir
    function getOpenableNodes(element) {
        return Array.from(element.querySelectorAll('.dump-node > .dump-list'), list => list.parentElement);
    }

    function initNodes(dump) {
        dump.querySelectorAll('.dump-node').forEach(node => {
            if (getList(node)) {
                const label = getLabel(node);
                label.tabIndex = 0;
                label.setAttribute('role', 'button');
                label.ariaExpanded = 'false';

                onSingleDoubleClick(label, () => { //Click, alternar solo el nodo actual
                    toggleNode(node, false);
                }, () => { //Doble click, alternar todos los nodos hijo
                    toggleNode(node, true);
                }, 200);
                label.addEventListener('keydown', e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleNode(node, false);
                    }
                });
            }

            if (node.dataset.type !== 'sensitive') {
                const copyButton = createButton('dump-copy', 'Copy', () => {
                    copyText(getCopyText(node), dump).then(() => 'Copied', () => 'Copy failed').then(result => {
                        copyButton.textContent = result;
                        setTimeout(() => {
                            copyButton.textContent = 'Copy';
                        }, 1200);
                    });
                });
                node.querySelector('.dump-header').append(copyButton);
            }
        });
    }

    function isOpen(node) {
        return getLabel(node).ariaExpanded === 'true';
    }

    //Abrir o cerrar un nodo, sin animación
    function setOpen(node, open) {
        const list = getList(node);
        if (list) {
            cancelAnimations(list);
            getLabel(node).ariaExpanded = open;
            list.style.display = open ? 'block' : 'none';
        }
    }

    function openSmallNodes(dump) {
        getRootNodes(dump).forEach(node => {
            const children = getChildren(node);
            if (children.length <= AUTO_OPEN_CHILDREN) {
                setOpen(node, true);

                if (node.dataset.type === 'exception') { //Mostrar dónde se ha producido el error
                    const source = children.find(child => child.dataset.type === 'source');
                    if (source) {
                        setOpen(source, true);
                    }
                }
            }
        });
    }

    function toggleNode(node, applyChildren) {
        const dump = node.closest('.dump');
        const list = getList(node);
        const open = !isOpen(node);
        getLabel(node).ariaExpanded = open;

        const toggleChildren = () => {
            if (applyChildren) {
                getOpenableNodes(list).forEach(child => {
                    setOpen(child, open);
                });
            }
        };

        if (!open) { //Primero ocultar el actual y luego los hijos
            animateSize(list, false, toggleChildren);
            return;
        }

        toggleChildren(); //Primero expandir los hijos y luego el actual
        animateSize(list, true, () => {
            updateVisibleContent(dump);
        });
        initSourceCodeViewer(dump); //Update codemirror on new source elements
    }

    function updateVisibleContent(dump) {
        //Fix CodeMirror error, not working properly when the element is hidden or changes its size
        dump.querySelectorAll('.CodeMirror').forEach(wrapper => {
            if (wrapper.editor && isVisible(wrapper)) {
                wrapper.editor.refresh();
            }
        });
        highlightMatches(dump);
    }

    /* Copiar */

    function getPart(node, name) {
        return getLabel(node).querySelector(`.dump-${name}`)?.textContent ?? '';
    }

    //Texto completo de un bloque, que en la cabecera de su nodo puede estar recortado
    function getBlockText(block) {
        const wrapper = block.querySelector('.CodeMirror');
        if (wrapper && wrapper.editor) {
            return wrapper.editor.getValue();
        }
        return block.dumpText === undefined ? block.textContent : block.dumpText;
    }

    function getCopyText(node) {
        const children = getChildren(node);
        const text = children.find(child => child.matches('.dump-string, .dump-message, .dump-link'));
        if (text) {
            return getBlockText(text);
        }

        const value = getPart(node, 'value');
        if (value && !['array', 'object'].includes(node.dataset.type)) {
            return value;
        }

        //Nodo con hijos: una línea por elemento
        const lines = children.filter(isNode).map(child => `${getPart(child, 'name')}: ${getCopyText(child)}`.replace(/^/gm, '    '));
        return [value || getPart(node, 'type'), ...lines].filter(Boolean).join('\n');
    }

    function copyText(text, dump) {
        if (navigator.clipboard) {
            return navigator.clipboard.writeText(text);
        }

        //El portapapeles solo existe en páginas seguras, y muchas webs de desarrollo usan http
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.cssText = 'position:fixed;top:0;opacity:0';
        dump.append(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        textarea.remove();
        return copied ? Promise.resolve() : Promise.reject(new Error('Unable to copy'));
    }

    /* Barra de herramientas */

    function initTools(dump) {
        const roots = getRootNodes(dump);
        const header = roots.find(getList)?.querySelector('.dump-header');
        if (!header) { //Solo hay valores simples
            return;
        }

        if (roots.some(root => getChildren(root).some(isNode))) {
            const count = document.createElement('span');
            count.className = 'dump-count';
            count.setAttribute('aria-live', 'polite');

            const input = document.createElement('input');
            input.type = 'search';
            input.className = 'dump-search';
            input.placeholder = 'Search';
            input.setAttribute('aria-label', 'Search in this dump');

            input.addEventListener('keydown', e => {
                if (e.key === 'Enter') { //El dump puede estar dentro de un formulario: no enviarlo
                    e.preventDefault();
                }
            });

            let timer;
            input.addEventListener('input', () => {
                clearTimeout(timer);
                timer = setTimeout(() => { //Esperar a que se deje de escribir, por si el dump es muy grande
                    const matches = search(dump, input.value.trim().toLowerCase());
                    count.textContent = matches === null ? '' : matches;
                    count.title = count.textContent && matches + (matches === 1 ? ' match' : ' matches');
                }, 150);
            });

            const allButton = createButton('dump-icon dump-all', '', () => {
                const nodes = getOpenableNodes(dump);
                const open = nodes.some(node => !isOpen(node));
                nodes.forEach(node => {
                    setOpen(node, open || roots.includes(node));
                });
                initSourceCodeViewer(dump);
                updateVisibleContent(dump);
            });
            setTitle(allButton, 'Open or close all');

            header.append(input, count, allButton);
        }

        initFullView(dump, header);
    }

    /**
     * Muestra solo los nodos que contienen el texto, sus padres y sus hijos
     * @returns {number|null} Número de coincidencias, o null si se ha quitado la búsqueda
     */
    function search(dump, query) {
        const nodes = getOpenableNodes(dump);
        if (query && !dump.dumpQuery) { //Recordar cómo estaba, para dejarlo igual al terminar
            dump.dumpOpenNodes = nodes.filter(isOpen);
        }
        const searching = Boolean(query || dump.dumpQuery);
        dump.dumpQuery = query;

        let matches = 0;
        const visit = (node, isRoot, parentMatches) => {
            let text = ['name', 'type', 'value'].map(name => getPart(node, name)).join(' ');
            if (node.dataset.type === 'step') { //Fichero y línea
                text += ` ${getPart(node, 'info')}`;
            }
            const ownMatch = !isRoot && text.toLowerCase().includes(query);
            let childMatch = false;

            getChildren(node).forEach(child => {
                let match;
                if (isNode(child)) {
                    match = visit(child, false, parentMatches || ownMatch);
                } else {
                    match = getBlockText(child).toLowerCase().includes(query);
                    //El texto de un nodo ya cuenta como su valor
                    matches += match && !(ownMatch && child.matches('.dump-string')) ? 1 : 0;
                }
                child.hidden = !(match || ownMatch || parentMatches);
                childMatch = childMatch || match;
            });

            matches += ownMatch ? 1 : 0;
            setOpen(node, isRoot || childMatch);
            return ownMatch || childMatch;
        };

        if (query) {
            getRootNodes(dump).forEach(node => {
                visit(node, true, false);
            });
        } else if (searching) {
            dump.querySelectorAll('li[hidden]').forEach(li => {
                li.hidden = false;
            });
            nodes.forEach(node => {
                setOpen(node, dump.dumpOpenNodes.includes(node));
            });
        }

        initSourceCodeViewer(dump);
        updateVisibleContent(dump);

        return query ? matches : null;
    }

    //Marcar las coincidencias visibles, sin modificar el HTML
    function highlightMatches(dump) {
        if (!window.Highlight || !window.CSS || !CSS.highlights) {
            return;
        }

        let highlight = CSS.highlights.get('dump-search');
        if (!highlight) {
            highlight = new Highlight();
            CSS.highlights.set('dump-search', highlight);
        }
        (dump.dumpRanges || []).forEach(range => {
            highlight.delete(range);
        });
        dump.dumpRanges = [];

        if (dump.dumpQuery) {
            dump.querySelectorAll('.dump-name, .dump-type, .dump-value, [data-type=step] .dump-info, .dump-string-text, .dump-message, .CodeMirror-line, pre.dump-code').forEach(element => {
                if (isVisible(element)) {
                    findRanges(element, dump.dumpQuery).forEach(range => {
                        dump.dumpRanges.push(range);
                        highlight.add(range);
                    });
                }
            });
        }
    }

    //El texto buscado puede estar repartido entre varios nodos, p.ej. en el código coloreado
    function findRanges(element, query) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let text = '';
        while (walker.nextNode()) {
            nodes.push({node: walker.currentNode, start: text.length});
            text += walker.currentNode.data;
        }

        const setBoundary = (range, method, position) => {
            const item = nodes.findLast(candidate => candidate.start <= position);
            range[method](item.node, Math.min(position - item.start, item.node.length));
        };

        const ranges = [];
        const lowerText = text.toLowerCase();
        for (let index = lowerText.indexOf(query); index >= 0; index = lowerText.indexOf(query, index + query.length)) {
            const range = document.createRange();
            setBoundary(range, 'setStart', index);
            setBoundary(range, 'setEnd', index + query.length);
            ranges.push(range);
        }
        return ranges;
    }

    function initFullView(dump, header) {
        let dialog = null;
        let closing = false;

        const close = () => {
            if (!closing) {
                closing = true;
                fade(dialog, 1, 0, () => {
                    if (dialog) { //El navegador puede haberlo cerrado antes
                        dialog.close();
                    }
                });
            }
        };

        const open = () => {
            //Dejar un hueco del mismo tamaño en el sitio del dump
            const placeholder = createDiv('');
            placeholder.style.height = `${dump.offsetHeight}px`;
            placeholder.style.margin = getComputedStyle(dump).margin;
            dump.before(placeholder);

            dialog = document.createElement('dialog');
            dialog.className = 'dump-dialog';
            dialog.setAttribute('aria-label', 'Dump');
            closing = false;

            //Cerrar al pulsar el fondo, pero no si el clic empezó dentro (p.ej. al seleccionar texto)
            let pressed;
            dialog.addEventListener('pointerdown', e => {
                pressed = e.target;
            });
            dialog.addEventListener('click', e => {
                if (e.target === dialog && pressed === dialog) {
                    close();
                }
            });

            dialog.addEventListener('cancel', e => { //Tecla Esc
                e.preventDefault();
                close();
            });

            //El navegador puede cerrarlo sin pasar por close(), p.ej. al pulsar Esc dos veces
            dialog.addEventListener('close', () => {
                placeholder.replaceWith(dump);
                dialog.remove();
                dialog = null;
                setTitle(button, 'Full view');
                button.focus({preventScroll: true});
                updateVisibleContent(dump);
            });

            setTitle(button, 'Close (Esc)');
            dialog.append(dump);
            document.body.append(dialog);
            dialog.showModal();
            button.focus();
            setOpen(header.parentElement, true);
            initSourceCodeViewer(dump);
            updateVisibleContent(dump);
            fade(dialog, 0, 1);
        };

        const button = createButton('dump-icon dump-full', '', () => {
            if (dialog) {
                close();
            } else {
                open();
            }
        });
        setTitle(button, 'Full view');
        header.append(button);
    }

    function initStringViewer(dump) {
        dump.querySelectorAll('.dump-string').forEach(viewer => {
            const text = viewer.textContent;
            viewer.dumpText = text;

            const textDiv = createDiv('dump-string-text');
            textDiv.textContent = text;
            viewer.replaceChildren(textDiv);

            if (!/<[a-z!\/]/i.test(text)) { //No es HTML
                return;
            }

            const select = asHtml => {
                textButton.setAttribute('aria-pressed', !asHtml);
                htmlButton.setAttribute('aria-pressed', asHtml);

                if (asHtml) {
                    const iframe = document.createElement('iframe');
                    iframe.title = 'Preview';
                    iframe.setAttribute('sandbox', ''); //El texto puede venir de fuera: no ejecutar sus scripts
                    iframe.srcdoc = text;
                    textDiv.replaceChildren(iframe);
                } else {
                    textDiv.textContent = text;
                }
                highlightMatches(dump);
            };
            const textButton = createButton('', 'Text', () => {
                select(false);
            });
            const htmlButton = createButton('', 'Preview', () => {
                select(true);
            });
            textButton.setAttribute('aria-pressed', true);
            htmlButton.setAttribute('aria-pressed', false);

            const tools = createDiv('dump-string-tools');
            tools.append(textButton, htmlButton);
            viewer.prepend(tools);
        });
    }

    function initSourceCodeViewer(dump) {
        const findCode = () => {
            const elements = Array.from(dump.querySelectorAll('.dump-code'));
            if (dump.matches('.dump-code') && dump.isConnected) {
                elements.push(dump);
            }
            return elements.filter(isVisible);
        };

        if (findCode().length === 0) {
            return;
        }

        loadCodemirror(dump.dumpSettings.static_url).then(() => {
            //Se buscan de nuevo, porque otro clic puede haberlos convertido durante la carga
            findCode().forEach(highlightCode);
            highlightMatches(dump);
        });
    }

    function loadCodemirror(staticUrl) {
        if (typeof CodeMirror === 'function') {
            return Promise.resolve();
        }

        codemirrorLoading = codemirrorLoading || new Promise((resolve, reject) => {
            ['/CodeMirror/codemirror.css', '/CodeMirror/theme/graynight.css'].forEach(path => {
                const link = document.createElement('link');
                link.rel = 'stylesheet';
                link.href = staticUrl + path;
                document.head.append(link);
            });

            const script = document.createElement('script');
            script.src = `${staticUrl}/CodeMirror/codemirror.min.js`;
            script.onload = resolve;
            script.onerror = () => {
                reject(new Error(`Unable to load ${script.src}`));
            };
            document.head.append(script);
        });

        return codemirrorLoading;
    }

    function highlightCode(element) {
        const data = element.dataset;
        const firstLine = parseInt(data.from || 1, 10);

        const options = {
            value: element.textContent,
            mode: languageModes[data.language] || data.language,
            theme: data.theme || 'graynight',
            lineNumbers: true,
            matchBrackets: true,
            readOnly: !data.editable,
            firstLineNumber: firstLine,
            viewportMargin: Infinity //Renderizar todas las líneas, ya que la altura es automática
        };

        let wrapper = element;
        let editor;
        if (data.editable) {
            editor = CodeMirror.fromTextArea(element, options);
        } else {
            editor = CodeMirror(w => {
                wrapper = w;
                element.replaceWith(w);
            }, options);
        }

        //Altura automática, sin afectar a otros editores que tenga la página
        editor.getWrapperElement().style.height = 'auto';

        if (data.highlight) {
            const line = data.highlight - firstLine;
            if (editor.addLineClass) {
                editor.addLineClass(line, 'background', 'highlighted');
                editor.addLineClass(line, 'gutter', 'highlighted');
            } else { //La página ya tenía cargado CodeMirror 2
                editor.setLineClass(line, 'highlighted');
            }
        }

        wrapper.editor = editor; //Used for direct access from DOM element
    }

})();
