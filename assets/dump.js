var init_dump;

(function () {
    "use strict";

    //Nombres de lenguaje que en CodeMirror 5 han pasado a ser variantes de otro modo
    var language_modes = {
        php: 'text/x-php',
        mysql: 'text/x-mysql',
        plsql: 'text/x-plsql',
        less: 'text/x-less',
        ocaml: 'text/x-ocaml',
        changes: 'rpm-changes',
        spec: 'rpm-spec'
    };

    var ANIMATION = {duration: 200, easing: 'ease-in-out'};

    var AUTO_OPEN_CHILDREN = 20; //Un dump con más elementos empieza cerrado
    var AUTO_OPEN_DUMPS = 5; //En una página con más dumps, p.ej. la de los logs, empiezan todos cerrados

    var codemirror_loading; //Promesa de carga de CodeMirror, compartida por todos los dumps

    /**
     * @param {string|Element|ArrayLike<Element>} elements Selector, elemento o lista de elementos
     * @param {{static_url: string}} settings
     */
    init_dump = function (elements, settings) {
        var run = function () {
            var list = typeof elements === 'string' ? document.querySelectorAll(elements) :
                (elements instanceof Element ? [elements] : elements);
            Array.from(list).forEach(function (element) {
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
        if (dump.dump_settings) {
            return;
        }
        dump.dump_settings = settings;

        if (dump.classList.contains('dump')) {
            init_headers(dump);
            init_string_viewer(dump);
            init_tools(dump);

            if (document.querySelectorAll('.dump').length <= AUTO_OPEN_DUMPS) {
                open_small_nodes(dump);
            }
        }

        //Load code viewer
        init_source_code_viewer(dump);
    }

    function create_element(class_name) {
        var element = document.createElement('div');
        element.className = class_name;
        return element;
    }

    function create_button(class_name, text, on_click) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'dump-button ' + class_name;
        button.textContent = text;
        button.addEventListener('click', on_click);
        return button;
    }

    function set_title(button, title) {
        button.title = title;
        button.setAttribute('aria-label', title);
    }

    function is_visible(element) {
        return element.getClientRects().length > 0;
    }

    function fade(element, from, to, on_finish) {
        element.style.opacity = to;
        element.animate([{opacity: from}, {opacity: to}], ANIMATION).onfinish = on_finish;
    }

    //Al terminar, una animación pendiente dejaría el elemento en su estado anterior
    function cancel_animations(element) {
        element.getAnimations().forEach(function (animation) {
            animation.cancel();
        });
    }

    //Mostrar u ocultar un elemento haciéndolo crecer o encoger desde su esquina superior izquierda
    function animate_size(element, show, on_finish) {
        cancel_animations(element);
        element.style.display = 'block';

        var style = getComputedStyle(element);
        var closed = {width: 0, height: 0, marginLeft: 0, opacity: 0, overflow: 'hidden'};
        var opened = {width: style.width, height: style.height, marginLeft: style.marginLeft, opacity: 1, overflow: 'hidden'};

        element.animate(show ? [closed, opened] : [opened, closed], ANIMATION).onfinish = function () {
            element.style.display = show ? 'block' : 'none';
            on_finish();
        };
    }

    function on_single_double_click(element, single_click_callback, double_click_callback, timeout) {
        var clicks = 0;
        element.addEventListener('click', function () {
            clicks++;
            if (clicks === 1) {
                setTimeout(function () {
                    if (clicks === 1) {
                        single_click_callback();
                    } else {
                        double_click_callback();
                    }
                    clicks = 0;
                }, timeout);
            }
        });
    }

    /* Nodos: cada cabecera va seguida de su contenido, si lo tiene */

    function get_content(header) {
        var content = header.nextElementSibling;
        return content && content.classList.contains('dump-content') ? content : null;
    }

    function get_root_headers(dump) {
        return Array.from(dump.querySelectorAll('.dump-firstnode > li > .dump-header'));
    }

    //Elementos del contenido de un nodo: cabeceras de otros nodos, o bloques de texto o código
    function get_children(header) {
        var content = get_content(header);
        return content ? Array.from(content.querySelectorAll(':scope > .dump-node > li')).map(function (li) {
            return li.firstElementChild;
        }).filter(Boolean) : [];
    }

    function is_header(element) {
        return element.classList.contains('dump-header');
    }

    function init_headers(dump) {
        dump.querySelectorAll('.dump-header').forEach(function (header) {
            var label = create_element('dump-label');
            while (header.firstChild) {
                label.append(header.firstChild);
            }
            header.append(label);

            if (header.classList.contains('dump-collapsed')) {
                label.tabIndex = 0;
                label.setAttribute('role', 'button');
                label.setAttribute('aria-expanded', 'false');

                on_single_double_click(label, function () { //Click, alternar solo el nodo actual
                    toggle_element(header, null, false);
                }, function () { //Doble click, alternar todos los nodos hijo
                    toggle_element(header, null, true);
                }, 200);
                label.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggle_element(header, null, false);
                    }
                });
            }

            if (!header.classList.contains('sensitive')) {
                var copy_button = create_button('dump-copy', 'Copy', function () {
                    copy_text(get_copy_text(header), dump).then(function () {
                        return 'Copied';
                    }, function () {
                        return 'Copy failed';
                    }).then(function (result) {
                        copy_button.textContent = result;
                        setTimeout(function () {
                            copy_button.textContent = 'Copy';
                        }, 1200);
                    });
                });
                header.append(copy_button);
            }
        });
    }

    function is_open(header) {
        return header.classList.contains('dump-expanded');
    }

    //Abrir o cerrar un nodo, sin animación
    function set_open(header, open) {
        var content = get_content(header);
        if (content) {
            cancel_animations(content);
            mark_open(header, open);
            content.style.display = open ? 'block' : 'none';
        }
    }

    function mark_open(header, open) {
        header.classList.toggle('dump-expanded', open);
        header.querySelector('.dump-label').setAttribute('aria-expanded', open);
    }

    function open_small_nodes(dump) {
        get_root_headers(dump).forEach(function (header) {
            var children = get_children(header);
            if (children.length <= AUTO_OPEN_CHILDREN) {
                set_open(header, true);

                if (header.classList.contains('exception')) { //Mostrar dónde se ha producido el error
                    children.filter(function (child) {
                        return get_content(child) && get_content(child).querySelector(':scope > .dump-node > li > .dump-source');
                    }).slice(0, 1).forEach(function (source) {
                        set_open(source, true);
                    });
                }
            }
        });
    }

    function toggle_element(header, show, apply_children) {
        var content = get_content(header);
        if (!content) {
            return;
        }

        show = show === null ? !is_open(header) : show; //Si está oculto, mostrar
        mark_open(header, show);

        var toggle_children = function () {
            if (apply_children) {
                content.querySelectorAll('.dump-collapsed').forEach(function (child) {
                    set_open(child, show);
                });
            }
        };

        if (!show) { //Primero ocultar el actual y luego los hijos
            animate_size(content, false, toggle_children);
            return;
        }

        toggle_children(); //Primero expandir los hijos y luego el actual
        animate_size(content, true, function () {
            update_visible_content(header.closest('.dump'));
        });
        init_source_code_viewer(header.closest('.dump')); //Update codemirror on new source elements
    }

    function update_visible_content(dump) {
        //Fix CodeMirror error, not working properly when the element is hidden or changes its size
        dump.querySelectorAll('.CodeMirror').forEach(function (wrapper) {
            if (wrapper.editor && is_visible(wrapper)) {
                wrapper.editor.refresh();
            }
        });
        highlight_matches(dump);
    }

    /* Copiar */

    function get_part(header, name) {
        var element = header.querySelector('.dump-label > .dump-' + name);
        return element ? element.textContent : '';
    }

    //Texto completo de un bloque, que en la cabecera de su nodo puede estar recortado
    function get_block_text(block) {
        var wrapper = block.querySelector('.CodeMirror');
        if (wrapper && wrapper.editor) {
            return wrapper.editor.getValue();
        }
        return block.dump_text === undefined ? block.textContent : block.dump_text;
    }

    function get_copy_text(header) {
        var children = get_children(header);
        var text = children.find(function (child) {
            return child.matches('.dump-string, .dump-exception, a');
        });
        if (text) {
            return get_block_text(text);
        }

        var value = get_part(header, 'value');
        if (value && !header.matches('.array, .object')) {
            return value;
        }

        //Nodo con hijos: una línea por elemento
        return [value || get_part(header, 'type')].concat(children.filter(is_header).map(function (child) {
            return (get_part(child, 'name') + ': ' + get_copy_text(child)).replace(/^/gm, '    ');
        })).filter(Boolean).join('\n');
    }

    function copy_text(text, dump) {
        if (navigator.clipboard) {
            return navigator.clipboard.writeText(text);
        }

        //El portapapeles solo existe en páginas seguras, y muchas webs de desarrollo usan http
        var textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.cssText = 'position:fixed;top:0;opacity:0';
        dump.append(textarea);
        textarea.select();
        var copied = document.execCommand('copy');
        textarea.remove();
        return copied ? Promise.resolve() : Promise.reject(new Error('Unable to copy'));
    }

    /* Barra de herramientas */

    function init_tools(dump) {
        var header = get_root_headers(dump).find(get_content);
        if (!header) { //Solo hay valores simples
            return;
        }

        var has_nodes = get_root_headers(dump).some(function (root) {
            return get_children(root).some(is_header);
        });
        if (has_nodes) {
            var count = document.createElement('span');
            count.className = 'dump-count';
            count.setAttribute('aria-live', 'polite');

            var input = document.createElement('input');
            input.type = 'search';
            input.className = 'dump-search';
            input.placeholder = 'Search';
            input.setAttribute('aria-label', 'Search in this dump');

            input.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') { //El dump puede estar dentro de un formulario: no enviarlo
                    e.preventDefault();
                }
            });

            var timer;
            input.addEventListener('input', function () {
                clearTimeout(timer);
                timer = setTimeout(function () { //Esperar a que se deje de escribir, por si el dump es muy grande
                    var matches = search(dump, input.value.trim().toLowerCase());
                    count.textContent = matches === null ? '' : matches;
                    count.title = count.textContent && matches + (matches === 1 ? ' match' : ' matches');
                }, 150);
            });

            var all_button = create_button('dump-icon dump-all', '', function () {
                var roots = get_root_headers(dump);
                var nodes = Array.from(dump.querySelectorAll('.dump-collapsed'));
                var open = nodes.some(function (node) {
                    return !is_open(node);
                });
                nodes.forEach(function (node) {
                    set_open(node, open || roots.includes(node));
                });
                init_source_code_viewer(dump);
                update_visible_content(dump);
            });
            set_title(all_button, 'Open or close all');

            header.append(input, count, all_button);
        }

        init_full_view(dump, header);
    }

    /**
     * Muestra solo los nodos que contienen el texto, sus padres y sus hijos
     * @returns {number|null} Número de coincidencias, o null si se ha quitado la búsqueda
     */
    function search(dump, query) {
        var nodes = Array.from(dump.querySelectorAll('.dump-collapsed'));
        if (query && !dump.dump_query) { //Recordar cómo estaba, para dejarlo igual al terminar
            dump.dump_open_nodes = nodes.filter(is_open);
        }
        var searching = Boolean(query || dump.dump_query);
        dump.dump_query = query;

        var matches = 0;
        var visit = function (header, is_root, parent_matches) {
            var text = ['name', 'type', 'value'].map(get_part.bind(null, header)).join(' ');
            if (header.classList.contains('step')) { //Fichero y línea
                text += ' ' + get_part(header, 'info');
            }
            var own_match = !is_root && text.toLowerCase().includes(query);
            var child_match = false;

            get_children(header).forEach(function (child) {
                var match;
                if (is_header(child)) {
                    match = visit(child, false, parent_matches || own_match);
                } else {
                    match = get_block_text(child).toLowerCase().includes(query);
                    //El texto de un nodo ya cuenta como su valor
                    matches += match && !(own_match && child.matches('.dump-string')) ? 1 : 0;
                }
                child.parentNode.hidden = !(match || own_match || parent_matches);
                child_match = child_match || match;
            });

            matches += own_match ? 1 : 0;
            set_open(header, is_root || child_match);
            return own_match || child_match;
        };

        if (query) {
            get_root_headers(dump).forEach(function (header) {
                visit(header, true, false);
            });
        } else if (searching) {
            dump.querySelectorAll('li[hidden]').forEach(function (li) {
                li.hidden = false;
            });
            nodes.forEach(function (node) {
                set_open(node, dump.dump_open_nodes.includes(node));
            });
        }

        init_source_code_viewer(dump);
        update_visible_content(dump);

        return query ? matches : null;
    }

    //Marcar las coincidencias visibles, sin modificar el HTML
    function highlight_matches(dump) {
        if (!window.Highlight || !window.CSS || !CSS.highlights) {
            return;
        }

        var highlight = CSS.highlights.get('dump-search');
        if (!highlight) {
            highlight = new Highlight();
            CSS.highlights.set('dump-search', highlight);
        }
        (dump.dump_ranges || []).forEach(function (range) {
            highlight.delete(range);
        });
        dump.dump_ranges = [];

        if (dump.dump_query) {
            dump.querySelectorAll('.dump-name, .dump-type, .dump-value, .step .dump-info, .dump-string-text, .dump-exception, .CodeMirror-line, pre.dump-code').forEach(function (element) {
                if (is_visible(element)) {
                    find_ranges(element, dump.dump_query).forEach(function (range) {
                        dump.dump_ranges.push(range);
                        highlight.add(range);
                    });
                }
            });
        }
    }

    //El texto buscado puede estar repartido entre varios nodos, p.ej. en el código coloreado
    function find_ranges(element, query) {
        var walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        var nodes = [];
        var text = '';
        while (walker.nextNode()) {
            nodes.push({node: walker.currentNode, start: text.length});
            text += walker.currentNode.data;
        }

        var set_boundary = function (range, method, position) {
            var item = nodes.findLast(function (candidate) {
                return candidate.start <= position;
            });
            range[method](item.node, Math.min(position - item.start, item.node.length));
        };

        var ranges = [];
        var lower_text = text.toLowerCase();
        for (var index = lower_text.indexOf(query); index >= 0; index = lower_text.indexOf(query, index + query.length)) {
            var range = document.createRange();
            set_boundary(range, 'setStart', index);
            set_boundary(range, 'setEnd', index + query.length);
            ranges.push(range);
        }
        return ranges;
    }

    function init_full_view(dump, header) {
        var dialog = null;
        var closing = false;

        var close = function () {
            if (!closing) {
                closing = true;
                fade(dialog, 1, 0, function () {
                    if (dialog) { //El navegador puede haberlo cerrado antes
                        dialog.close();
                    }
                });
            }
        };

        var open = function () {
            //Dejar un hueco del mismo tamaño en el sitio del dump
            var placeholder = create_element('');
            placeholder.style.height = dump.offsetHeight + 'px';
            placeholder.style.margin = getComputedStyle(dump).margin;
            dump.before(placeholder);

            dialog = document.createElement('dialog');
            dialog.className = 'dump-dialog';
            dialog.setAttribute('aria-label', 'Dump');
            closing = false;

            //Cerrar al pulsar el fondo, pero no si el clic empezó dentro (p.ej. al seleccionar texto)
            var pressed;
            dialog.addEventListener('pointerdown', function (e) {
                pressed = e.target;
            });
            dialog.addEventListener('click', function (e) {
                if (e.target === dialog && pressed === dialog) {
                    close();
                }
            });

            dialog.addEventListener('cancel', function (e) { //Tecla Esc
                e.preventDefault();
                close();
            });

            //El navegador puede cerrarlo sin pasar por close(), p.ej. al pulsar Esc dos veces
            dialog.addEventListener('close', function () {
                dump.classList.remove('overlay');
                placeholder.replaceWith(dump);
                dialog.remove();
                dialog = null;
                set_title(button, 'Full view');
                button.focus({preventScroll: true});
                update_visible_content(dump);
            });

            dump.classList.add('overlay');
            set_title(button, 'Close (Esc)');
            dialog.append(dump);
            document.body.append(dialog);
            dialog.showModal();
            button.focus();
            set_open(header, true);
            init_source_code_viewer(dump);
            update_visible_content(dump);
            fade(dialog, 0, 1);
        };

        var button = create_button('dump-icon dump-full', '', function () {
            if (dialog) {
                close();
            } else {
                open();
            }
        });
        set_title(button, 'Full view');
        header.append(button);
    }

    function init_string_viewer(dump) {
        dump.querySelectorAll('.dump-string').forEach(function (viewer) {
            var text = viewer.textContent;
            viewer.dump_text = text;

            var text_div = create_element('dump-string-text');
            text_div.textContent = text;
            viewer.replaceChildren(text_div);

            if (!/<[a-z!\/]/i.test(text)) { //No es HTML
                return;
            }

            var select = function (as_html) {
                text_button.setAttribute('aria-pressed', !as_html);
                html_button.setAttribute('aria-pressed', as_html);

                if (as_html) {
                    var iframe = document.createElement('iframe');
                    iframe.title = 'Preview';
                    iframe.setAttribute('sandbox', ''); //El texto puede venir de fuera: no ejecutar sus scripts
                    iframe.srcdoc = text;
                    text_div.replaceChildren(iframe);
                } else {
                    text_div.textContent = text;
                }
                highlight_matches(dump);
            };
            var text_button = create_button('', 'Text', function () {
                select(false);
            });
            var html_button = create_button('', 'Preview', function () {
                select(true);
            });
            text_button.setAttribute('aria-pressed', true);
            html_button.setAttribute('aria-pressed', false);

            var tools = create_element('dump-string-tools');
            tools.append(text_button, html_button);
            viewer.prepend(tools);
        });
    }

    function init_source_code_viewer(dump) {
        var find_code = function () {
            var elements = Array.from(dump.querySelectorAll('.dump-code'));
            if (dump.matches('.dump-code') && dump.isConnected) {
                elements.push(dump);
            }
            return elements.filter(is_visible);
        };

        if (find_code().length === 0) {
            return;
        }

        load_codemirror(dump.dump_settings.static_url).then(function () {
            //Se buscan de nuevo, porque otro clic puede haberlos convertido durante la carga
            find_code().forEach(highlight_code);
            highlight_matches(dump);
        });
    }

    function load_codemirror(static_url) {
        if (typeof CodeMirror === 'function') {
            return Promise.resolve();
        }

        codemirror_loading = codemirror_loading || new Promise(function (resolve, reject) {
            ['/CodeMirror/codemirror.css', '/CodeMirror/theme/graynight.css'].forEach(function (path) {
                var link = document.createElement('link');
                link.rel = 'stylesheet';
                link.href = static_url + path;
                document.head.append(link);
            });

            var script = document.createElement('script');
            script.src = static_url + '/CodeMirror/codemirror.min.js';
            script.onload = resolve;
            script.onerror = function () {
                reject(new Error('Unable to load ' + script.src));
            };
            document.head.append(script);
        });

        return codemirror_loading;
    }

    function highlight_code(element) {
        var data = element.dataset;
        var first_line = parseInt(data.from || 1, 10);

        var options = {
            value: element.textContent,
            mode: language_modes[data.language] || data.language,
            theme: data.theme || 'graynight',
            lineNumbers: true,
            matchBrackets: true,
            readOnly: !data.editable,
            firstLineNumber: first_line,
            viewportMargin: Infinity //Renderizar todas las líneas, ya que la altura es automática
        };

        var wrapper = element;
        var editor;
        if (data.editable) {
            editor = CodeMirror.fromTextArea(element, options);
        } else {
            editor = CodeMirror(function (w) {
                wrapper = w;
                element.replaceWith(w);
            }, options);
        }

        //Altura automática, sin afectar a otros editores que tenga la página
        editor.getWrapperElement().style.height = 'auto';

        if (data.highlight) {
            var line = data.highlight - first_line;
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
