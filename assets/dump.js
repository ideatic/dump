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
            //Set mechanism of expansion and contraction of nodes through mouse clicks
            init_toggles(dump);

            //Init overlay
            init_overlay(dump);

            //Add dynamic HTML viewer for text strings
            init_string_viewer(dump);
        }

        //Load code viewer
        init_source_code_viewer(dump);
    }

    function create_element(class_name) {
        var element = document.createElement('div');
        element.className = class_name;
        return element;
    }

    function is_visible(element) {
        return element.getClientRects().length > 0;
    }

    function fade_in(element, opacity) {
        element.style.opacity = opacity;
        element.animate([{opacity: 0}, {opacity: opacity}], 200);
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

    function init_toggles(dump) {
        dump.querySelectorAll('.dump-collapsed').forEach(function (header) {
            on_single_double_click(header, function () { //Click, alternar solo el nodo actual
                toggle_element(header, null, false);
            }, function () { //Doble click, alternar todos los nodos hijo
                toggle_element(header, null, true);
            }, 200);
        });
    }

    function toggle_element(header, show, apply_children) {
        var content = header.nextElementSibling;
        if (!content || !content.classList.contains('dump-content')) {
            return;
        }

        show = show === null ? !is_visible(content) : show; //Si está oculto, mostrar
        header.classList.toggle('dump-expanded', show);
        content.style.display = show ? 'block' : 'none';

        if (apply_children) {
            content.querySelectorAll('.dump-collapsed').forEach(function (child) {
                toggle_element(child, show, false);
            });
        }

        if (show) {
            fade_in(content, 1);

            //Fix CodeMirror error, not working properly when the element is hidden
            content.querySelectorAll('.CodeMirror').forEach(function (wrapper) {
                if (wrapper.editor) {
                    wrapper.editor.refresh();
                }
            });

            init_source_code_viewer(header.closest('.dump')); //Update codemirror on new source elements
        }
    }

    function init_overlay(dump) {
        //Añadir botón para mostrar los datos superpuestos al resto de elementos
        var expand_button = create_element('dump-expand');
        dump.append(expand_button);

        expand_button.addEventListener('click', function () {
            var first_header = dump.querySelector('.dump-collapsed');

            //Crear capa de superposición a todo el body (tipo 'fancybox')
            var overlay = create_element('');
            overlay.id = 'dump-overlay';
            overlay.style.display = 'block';
            document.body.append(overlay);

            var resize_overlay = function () {
                overlay.style.height = document.documentElement.scrollHeight + 'px';
            };
            window.addEventListener('resize', resize_overlay);

            //Insertar señuelo con el mismo tamaño que el elemento original
            var dummy = create_element('dump');
            var style = getComputedStyle(dump);
            dummy.style.width = style.width;
            dummy.style.height = style.height;
            dump.before(dummy);

            //Close button
            var close_button = create_element('dump-close');
            dump.append(close_button);

            var close = function () {
                window.removeEventListener('resize', resize_overlay);
                overlay.remove();
                close_button.remove();
                dummy.replaceWith(dump);
                dump.classList.remove('overlay');
                dump.style.top = '';
                dump.style.opacity = '';

                //contract dump
                if (first_header) {
                    toggle_element(first_header, false, true);
                }
            };
            close_button.addEventListener('click', close);
            overlay.addEventListener('click', close);

            //Show overlay
            dump.classList.add('overlay');
            dump.style.top = (window.scrollY + 125) + 'px';
            document.body.append(dump);
            if (first_header) {
                toggle_element(first_header, true, false); //Expandir nodo
            }
            resize_overlay();

            fade_in(overlay, 0.7);
            fade_in(dump, 1);
        });
    }

    function init_string_viewer(dump) {
        dump.querySelectorAll('.dump-string').forEach(function (viewer) {
            var text = viewer.textContent;

            var tools = create_element('dump-string-tools');
            tools.innerHTML = '<span class="dump-string-format-plain dump-selected">PLAIN</span> <span class="dump-string-format-html">HTML</span>';
            var text_div = create_element('dump-string-text');
            text_div.textContent = text;
            viewer.replaceChildren(tools, text_div);

            var plain_button = tools.firstElementChild;
            var html_button = tools.lastElementChild;
            var select = function (as_html) {
                plain_button.classList.toggle('dump-selected', !as_html);
                html_button.classList.toggle('dump-selected', as_html);

                if (as_html) { //Mostrar HTML
                    var iframe = document.createElement('iframe');
                    iframe.style.background = '#fff';
                    iframe.srcdoc = text;
                    text_div.replaceChildren(iframe);
                } else { //Mostrar texto plano
                    text_div.textContent = text;
                }
            };
            plain_button.addEventListener('click', function () {
                select(false);
            });
            html_button.addEventListener('click', function () {
                select(true);
            });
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

        if (data.highlight) {
            var line = data.highlight - first_line;
            if (editor.addLineClass) {
                editor.addLineClass(line, 'background', 'highlighted');
            } else { //La página ya tenía cargado CodeMirror 2
                editor.setLineClass(line, 'highlighted');
            }
        }

        wrapper.editor = editor; //Used for direct access from DOM element
    }

})();
