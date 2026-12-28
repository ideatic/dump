<?php

declare(strict_types=1);

/**
 * @internal
 */
class DumpRender
{
    /** Text shown instead of a sensitive value */
    private const string SENSITIVE_MASK = '##Sensitive##';

    /** Shown instead of the content of a value that is too deep or already rendered */
    private const string RECURSION_MARK = '∞';

    private array $_recursionObjects = [];

    /** @var array<class-string, array<string, true>> Sensitive property names, by class */
    private array $_sensitiveProperties = [];

    /**
     * @param int    $nestingLevel Max nesting level to render
     * @param string $assetsURL    URL to assets
     * @param string $format       'html', 'json' or any other value for plain text
     */
    public function __construct(
            private readonly int $nestingLevel,
            private readonly string $assetsURL,
            private readonly string $format = 'html',
            private readonly bool $showCaller = true,
            private readonly bool $showTypes = true,
            private readonly bool $showExtraInfo = true,
            private readonly bool $countElements = true,
    ) {
    }

    /**
     * Gets information about one or more PHP variables and return it in HTML code.
     *
     * @param string|array $name Name of the analyzed var, or dictionary with several vars and names
     */
    public function render(string|array $name, mixed $value = null): string
    {
        $data = is_array($name) ? $name : [$name => $value];
        $showCaller = $this->showCaller;

        // Render data
        $action = '';
        $step = null;
        if (count($data) == 1 && ($e = array_first($data)) instanceof Throwable) {
            $this->_recursionObjects = [];
            $inner = [$this->_renderException('', $e)];

            // Caller info
            $showCaller = $this->format == 'html';
            $action = 'Thrown';
            $step = ['file' => Dump::cleanPath($e->getFile()), 'line' => $e->getLine()];
        } else {
            $inner = [];
            foreach ($data as $name => $value) {
                $this->_recursionObjects = [];

                $inner[] = $this->_render(empty($name) || is_numeric($name) ? '' : $name, $value);
            }

            // Caller info
            if ($showCaller) {
                $action = 'Called';
                foreach (array_reverse(debug_backtrace(DEBUG_BACKTRACE_IGNORE_ARGS)) as $frame) {
                    if (stripos($frame['function'], 'dump') === 0 || strtolower($frame['class'] ?? '') == 'dump') {
                        // No hay fichero si la llamada viene de una función interna, p.ej. array_map('dump', ...)
                        if (isset($frame['file'], $frame['line'])) {
                            $step = ['file' => Dump::cleanPath($frame['file']), 'line' => $frame['line']];
                        }
                        break;
                    }
                }
            }
        }

        $result = [];
        if ($this->format == 'html') {
            // Generate HTML
            $result[] = '<div class="dump">';

            // Loader
            $result[] = self::assetsLoader('init_dump(".dump",{static_url:"' . $this->assetsURL . '"})', $this->assetsURL);

            // Body
            $result[] = '<ul class="dump-list">' . implode('', $inner) . '</ul>';

            // Footer
            if ($step && $showCaller) {
                $result[] = self::htmlElement('div', ['class' => 'dump-footer'], "{$action} from {$step['file']}, line {$step['line']}");
            }

            $result[] = '</div>';
        } else {
            // Body
            $result = $inner;

            // Footer
            if ($step && $showCaller) {
                $result[] = "\n{$action} from {$step['file']}, line {$step['line']}";
            }
        }

        return trim(implode('', $result));
    }

    private function _render(string $name, mixed $data, int $level = 0, ?string $metadata = null): string
    {
        // PHP envuelve en este objeto los argumentos marcados como sensibles en las trazas
        if ($data instanceof SensitiveParameterValue) {
            $data = self::SENSITIVE_MASK;
        }
        if ($data === self::SENSITIVE_MASK && $this->format == 'html') {
            return $this->_renderItem($name, 'Sensitive', 'Sensitive value hidden', $level, $metadata);
        }

        $memoryLimit = ini_parse_quantity((string)ini_get('memory_limit'));
        if ($memoryLimit > 0 && memory_get_usage() > $memoryLimit * 0.75) {
            return $this->_renderItem($name, '×', 'Memory exhausted', $level, $metadata);
        }

        return match (true) {
            $data instanceof Throwable => $this->_renderException($name, $data, $level),
            is_object($data) => $this->_renderObject($name, $data, $level, $metadata),
            is_array($data) => $this->_renderArray($name, $data, $level, $metadata),
            is_string($data) => $this->_renderString($name, $data, $level, $metadata),
            is_resource($data) => $this->_renderItem($name, 'Resource', get_resource_type($data), $level, $metadata),
            is_float($data) => $this->_renderItem($name, 'Float', $data, $level, $metadata),
            is_int($data) => $this->_renderItem($name, 'Integer', $data, $level, $metadata),
            is_bool($data) => $this->_renderItem($name, 'Boolean', $data ? 'TRUE' : 'FALSE', $level, $metadata),
            $data === null => $this->_renderItem($name, 'NULL', null, $level, $metadata),
            default => $this->_renderItem($name, '?', print_r($data, true), $level, $metadata), // P.ej. un recurso ya cerrado
        };
    }

    private function _renderString(string $name, string $data, int $level, ?string $metadata): string
    {
        $length = strlen($data);
        $isHTML = $this->format == 'html';

        $children = match (true) {
            !$isHTML => '',
            // URL. Otros esquemas no se enlazan, porque javascript:// ejecutaría código
            preg_match('#^(https?|ftp):\/\/([\w@][\w.:@]+)\/?[\w\.?=%&=\-@/$,]*$#i', $data) === 1
                => self::_renderLink($data, $data),
            // Email
            preg_match('#^([a-zA-Z0-9_\-\.]+)@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.)|(([a-zA-Z0-9\-]+\.)+))([a-zA-Z]{2,4}|[0-9]{1,3})$#', $data) === 1
                => self::_renderLink("mailto:{$data}", $data),
            // Only expand if is a long text or HTML code. Las llaves se protegen por las plantillas Angular y Twig
            $length > 15 || str_contains($data, '<')
                => self::htmlElement('li', ['class' => 'dump-string'], str_replace(['{', '}'], ['&#123;', '&#125;'], htmlspecialchars($data))),
            default => '',
        };

        $value = $isHTML && $length > 100 ? substr($data, 0, 100) . '...' : $data;

        return $this->_renderItem($name, 'String', $value, $level, $metadata, $length . ($isHTML ? ' chars' : ' characters'), $children);
    }

    private static function _renderLink(string $url, string $text): string
    {
        $link = self::htmlElement('a', ['href' => $url, 'target' => '_blank'], htmlspecialchars($text));
        return self::htmlElement('li', ['class' => 'dump-link'], $link);
    }

    private function _renderItem(
            string $name,
            string $type,
            mixed $value,
            int $level,
            ?string $metadata = null,
            string $extraInfo = '',
            mixed $children = null,
            ?string $dataType = null,
    ): string {
        if ($this->format == 'html') {
            return $this->_renderItemHTML($name, $type, $value, $metadata, $extraInfo, $children, $dataType);
        }

        // Variable info
        $info = '';
        if (!empty($type) && $this->showTypes) {
            $info .= !empty($metadata) ? "{$metadata}, {$type}" : $type;
        }
        if (!empty($extraInfo)) {
            if (!empty($info)) {
                $info .= ', ';
            }
            $info .= $extraInfo;
        }

        // Child data
        if (!empty($children) && !is_array($children)) {
            $children = [$children];
        }

        $result = [];
        if ($name !== '') {
            if ($this->format == 'json') {
                $result[] = "{$name}: ";
            } else {
                $result[] = "[{$name}] => ";
            }
        }

        // Value
        $typeInfo = !empty($info) && $this->showTypes ? $info : '';
        if ($this->format == 'json') {
            if ($type == 'String') {
                $result[] = "\"{$value}\"";
                $typeInfo = false;
            } elseif ($type == 'NULL') {
                $result[] = 'NULL';
                $typeInfo = false;
            } elseif ($type == 'Integer' || $type == 'Boolean' || $type == 'Float') {
                $result[] = $value;

                if (!($type == 'Float' && ctype_digit("{$value}"))) {// Si es float pero sin decimales, mostrar el tipo
                    $typeInfo = false;
                }
            } elseif ($type == 'Object') {
                $typeInfo = preg_replace('/\bObject\,?\s*/i', "{$value}, ", $typeInfo);
            } elseif ($type == 'Array') {
                $typeInfo = preg_replace('/\bArray\,?\s*/i', '', $typeInfo);// Ya se diferencian arrays de objetos
            } else {
                $result[] = $value . ' ';
            }
        } else {
            $result[] = $value;
        }

        // Value info
        if ($this->format != 'json') {
            if ($typeInfo) {
                $result[] = " ({$typeInfo})";
            }

            $result[] = "\n";
        }

        if (!empty($children)) {
            $opener = $type == 'Array' ? '[' : '{';

            if ($this->format == 'json') {
                $result[] = $opener;
                if ($typeInfo) {
                    $result[] = str_replace(', 1 fields', '', " // {$typeInfo}");
                }
            } else {
                $result[] = $opener;
            }

            $result[] = "\n";


            $pad = "\t";// $pad = '    ';
            foreach ($children as $k => $item) {
                $children[$k] = $pad . str_replace("\n", "\n{$pad}", trim($item));
            }
            $result[] = implode($this->format == 'json' ? ",\n" : "\n", $children);

            $result[] = "\n" . ($type == 'Array' ? ']' : '}') . "\n";
        } elseif ($this->format == 'json') {
            if ($type == 'Array') {
                $result[] = "[]\n";
            } elseif ($type == 'Object') {
                $result[] = "{} // {$typeInfo}\n";
            } elseif ($typeInfo) {
                $result[] = " // {$typeInfo}";
            }
        }

        return implode('', $result);
    }

    /**
     * @param string|list<string>|null $children Elementos <li> ya generados, o RECURSION_MARK
     */
    private function _renderItemHTML(
            string $name,
            string $type,
            mixed $value,
            ?string $metadata,
            string $extraInfo,
            string|array|null $children,
            ?string $dataType,
    ): string {
        $dataType ??= ctype_alpha($type) ? strtolower($type) : '';

        // El color ya indica el tipo de estos valores: su nombre solo se muestra al pasar el ratón
        $isKnownType = in_array($type, ['Array', 'Object', 'String', 'Integer', 'Float', 'Boolean', 'NULL', 'Sensitive'], true);
        $value = match ($type) {
            'Array' => 'array',
            'NULL' => 'null',
            'Boolean' => strtolower((string)$value),
            'Float' => var_export($value, true), // Conserva el .0 de los números sin decimales
            default => (string)$value,
        };

        $label = [];
        if ($name !== '') {
            $label[] = self::htmlElement('span', ['class' => 'dump-name'], htmlspecialchars($name));
        }
        if ($this->showExtraInfo) {
            // La visibilidad pública es la normal: solo se indican las demás
            $modifiers = trim(str_replace('public', '', strtolower($metadata ?? '')), ', ');
            if ($modifiers !== '') {
                $label[] = self::htmlElement('span', ['class' => 'dump-modifier'], $modifiers);
            }
            if ($type !== '' && $this->showTypes && !$isKnownType) {
                $label[] = self::htmlElement('span', ['class' => 'dump-type'], htmlspecialchars($type));
            }
        }
        if ($value !== '' || $type == 'String') {
            $label[] = self::htmlElement('span', ['class' => 'dump-value'], htmlspecialchars($value));
        }
        if ($extraInfo !== '' && $this->showExtraInfo) {
            $label[] = self::htmlElement('span', ['class' => 'dump-info'], htmlspecialchars($extraInfo));
        }

        $attributes = ['class' => 'dump-header'];
        if ($isKnownType && $this->showTypes && $this->showExtraInfo) {
            $attributes['title'] = $metadata ? "{$metadata}, {$type}" : $type;
        }
        $content = self::htmlElement('div', $attributes, self::htmlElement('div', ['class' => 'dump-label'], implode(' ', $label)));

        if (!empty($children)) {
            $items = $children === self::RECURSION_MARK ? "<li>{$children}</li>" : implode('', (array)$children);
            $content .= self::htmlElement('ul', ['class' => 'dump-list'], $items);
        }

        return self::htmlElement('li', ['class' => 'dump-node', 'data-type' => $dataType ?: false], $content);
    }

    private function _renderException(string $name, Throwable $exception, int $level = 0): string
    {
        $children = [];

        // Basic info about the exception
        $path = Dump::cleanPath($exception->getFile());
        $message = Dump::cleanPath($exception->getMessage());

        if ($this->format == 'html') {
            // El mensaje ya está en la cabecera: solo se repite si ahí no se puede leer entero
            if (strlen($message) > 80 || str_contains($message, "\n") || strip_tags($message) !== $message) {
                $children[] = self::htmlElement('li', ['class' => 'dump-message'], htmlspecialchars($message));
            }

            // Source code
            $trace = Dump::backtrace($exception->getTrace());
            $source = self::getSource($exception->getFile(), $exception->getLine());
            if ($source) {
                $children[] = $this->_renderSourceCode('Source', $source, $level + 1, $path, $exception->getLine());
            }
        } else {
            $children[] = $this->_renderItem('Location', '', "{$path}:{$exception->getLine()}", $level + 1);

            $trace = Dump::backtraceSmall($exception->getTrace());
        }

        // Optional information
        $fields = [
            'Context' => $this->_exceptionField($exception, 'context'),
            'Data' => $this->_exceptionField($exception, 'data'),
            'Code' => $exception->getCode() ?: null,
            'Previous' => $exception->getPrevious(),
            'UserMessage' => $this->_exceptionField($exception, 'userMessage') ?: null,
        ];
        foreach ($fields as $label => $value) {
            if ($value !== null) {
                $children[] = $this->_render($label, $value, $level + 1);
            }
        }

        // Backtrace
        if (is_string($trace)) {
            if ($trace !== '') {
                $children[] = $this->_renderItem('Trace', '', $trace, $level + 1);
            }
        } else {
            $traceChildren = [];

            foreach ($trace as $stepIndex => $step) {
                $stepChildren = [];
                foreach ($step as $k => $v) {
                    if ($k == 'source') {
                        if ($v) { // Las llamadas internas de PHP no tienen código
                            $stepChildren[] = $this->_renderSourceCode($k, $v, $level + 1, $step['file'], $step['line']);
                        }
                    } elseif (!in_array($k, ['function', 'file', 'line'], true)) {
                        $stepChildren[] = $this->_render($k, $v, $level + 1);
                    }
                }

                $info = $step['file'] ? "{$step['file']}:{$step['line']}" : '';
                $traceChildren[] = $this->_renderItem((string)$stepIndex, $step['function'], '', $level, '', $info, $stepChildren, 'step');
            }

            $children[] = $this->_renderItem('Trace', '', '', $level, '', count($trace) . ' steps', $traceChildren);
        }

        // En el primer nivel no hay nombre de variable: se muestra la clase en su lugar
        [$name, $type] = $level == 0 ? [$exception::class, ''] : [$name, $exception::class];

        return $this->_renderItem($name, $type, strip_tags($message), $level, '', '', $children, 'exception');
    }

    /**
     * Reads optional information of an exception, from its public property or from its getter
     */
    private function _exceptionField(Throwable $exception, string $property): mixed
    {
        if (isset($this->_getSensitiveProperties($exception)[$property])) {
            return self::SENSITIVE_MASK;
        }

        // Fuera de la clase, get_object_vars solo devuelve las propiedades públicas e inicializadas
        $value = get_object_vars($exception)[$property] ?? null;
        $getter = 'get' . ucfirst($property);
        if ($value === null && method_exists($exception, $getter) && is_callable([$exception, $getter])) {
            $value = $exception->$getter();
        }

        return $value;
    }

    private function _renderArray(string $name, array $data, int $level = 0, ?string $metadata = null): string
    {
        if ($level < $this->nestingLevel || !$data) { // Render items
            // Ignore keys in normal zero-based indexed arrays
            $ignoreKeys = $this->format == 'json' && array_is_list($data);

            $children = [];
            foreach ($data as $key => $value) {
                $children[] = $this->_render($ignoreKeys ? '' : (string)$key, $value, $level + 1);
            }

            // Short lists of scalars are rendered in one line
            if ($ignoreKeys && array_all($data, fn(mixed $value): bool => is_scalar($value)) && array_sum(array_map(strlen(...), $children)) < 450) {
                return ($name ? "{$name}: " : '') . '[' . str_replace(["\n", "\t"], '', implode(', ', $children)) . ']';
            }
        } else {
            $children = self::RECURSION_MARK;
        }

        // Render item
        return $this->_renderItem($name, 'Array', '', $level, $metadata, $this->countElements ? count($data) . ' items' : '', $children);
    }

    private function _renderObject(string $name, object $data, int $level = 0, ?string $metadata = null): string
    {
        $recursive = $level > 4 && in_array($data, $this->_recursionObjects, true);

        $propertiesCount = 0;
        if ($level < $this->nestingLevel && !$recursive) {
            // Render object fields
            $children = [];
            $rendered = [];
            $sensitive = $this->_getSensitiveProperties($data);

            if (method_exists($data, '__debugInfo')) {
                $properties = $data->__debugInfo() ?? [];
            } else {
                // Declared properties, including the private ones of the parent classes
                for ($class = $data instanceof stdClass ? null : new ReflectionClass($data); $class; $class = $class->getParentClass()) {
                    foreach ($class->getProperties() as $property) {
                        if (isset($rendered[$property->name])) {
                            continue;
                        }

                        $visibility = match (true) {
                            $property->isPrivate() => 'Private',
                            $property->isProtected() => 'Protected',
                            default => 'Public',
                        };
                        $value = isset($sensitive[$property->name]) ? self::SENSITIVE_MASK : $this->_getPropertyValue($property, $data);

                        $children[] = $this->_render($property->name, $value, $level + 1, $property->isStatic() ? "Static, {$visibility}" : $visibility);
                        $rendered[$property->name] = true;
                    }
                }

                // Find runtime properties
                try {
                    $properties = get_object_vars($data);
                } catch (Throwable $err) {
                    $properties = ['## ERROR with get_object_vars##' => $err];
                }
            }

            // Add properties as child of the current node
            foreach ($properties as $key => $value) {
                if (!isset($rendered[$key])) {
                    // __debugInfo() puede devolver propiedades sensibles. Con (array)$this, su clave es "\0Clase\0nombre"
                    $plainKey = substr((string)$key, (int)strrpos("\0{$key}", "\0"));
                    $children[] = $this->_render((string)$key, isset($sensitive[$plainKey]) ? self::SENSITIVE_MASK : $value, $level + 1);
                }
            }

            $propertiesCount = count($children);
            $this->_recursionObjects[] = $data;
        } else {
            $children = self::RECURSION_MARK;
        }

        // Render item
        return $this->_renderItem($name, 'Object', $data::class, $level, $metadata, "{$propertiesCount} fields", $children);
    }

    private function _getPropertyValue(ReflectionProperty $property, object $object): mixed
    {
        $name = $property->name;

        try {
            return match (true) {
                $property->isStatic() => $property->isInitialized() ? $property->getValue() : '?',
                $property->isInitialized($object) => $property->getValue($object),
                isset($object->$name) => $object->$name, // Propiedad eliminada con unset() y servida por __get
                default => '?',
            };
        } catch (Throwable) {
            return '##ERROR##';
        }
    }

    /**
     * Names of the properties whose value must be hidden: those promoted from a constructor parameter marked with
     * #[\SensitiveParameter], and those marked with #[Sensitive]
     *
     * @return array<string, true>
     */
    private function _getSensitiveProperties(object $object): array
    {
        if (isset($this->_sensitiveProperties[$object::class])) {
            return $this->_sensitiveProperties[$object::class];
        }

        $names = [];
        // Se recorren también los padres, porque sus propiedades privadas no aparecen en la clase hija
        for ($class = new ReflectionClass($object); $class; $class = $class->getParentClass()) {
            foreach ($class->getProperties() as $property) {
                foreach ($property->getAttributes() as $attribute) {
                    // Dentro de un namespace, PHP resuelve #[Sensitive] como App\Sensitive
                    if (preg_match('/(^|\\\\)Sensitive$/i', $attribute->getName())) {
                        $names[$property->name] = true;
                    }
                }
            }

            // PHP no copia #[\SensitiveParameter] a la propiedad promocionada: hay que mirar el parámetro
            foreach ($class->getConstructor()?->getParameters() ?? [] as $parameter) {
                if ($parameter->isPromoted() && $parameter->getAttributes(SensitiveParameter::class)) {
                    $names[$parameter->name] = true;
                }
            }
        }

        return $this->_sensitiveProperties[$object::class] = $names;
    }

    private function _renderSourceCode(string $name, string $value, int $level, ?string $file = null, ?int $line = null): string
    {
        return $this->_renderItem(
                $name,
                '',
                "{$file}:{$line}",
                $level,
                '',
                '',
                self::htmlElement('li', ['class' => 'dump-source'], $value),
                'source',
        );
    }

    /* Helpers */

    /**
     * Read the source code from a file, centered in a line number, with a specific padding and applying a highlight
     * @internal
     */
    public static function getSource(string $file, int $lineNumber, int $padding = 10): ?string
    {
        if (!$file || !is_readable($file)) { // Error de lectura
            return null;
        }

        // Open file
        $handle = fopen($file, 'r');
        if (!$handle) {
            return null;
        }

        // Set padding
        $start = max(1, $lineNumber - $padding);
        $end = $lineNumber + $padding;

        $source = [];
        for ($line = 1; ($row = fgets($handle)) !== false && $line < $end; $line++) {
            if ($line >= $start) {
                $source[] = trim($row) == '' ? "&nbsp;\n" : htmlspecialchars($row, ENT_NOQUOTES);
            }
        }

        // Close file
        fclose($handle);

        return '<pre class="dump-code" data-language="php" data-from="' . $start . '" data-highlight="' . $lineNumber .
                '" data-theme="graynight">' . rtrim(implode('', $source), "\r\n") . '</pre>';
    }


    public static function assetsLoader(string $onLoadCode, string $staticURL): string
    {
        ob_start();
        ?>
        <script>
            (function () {
                var queue = window._dumpq = window._dumpq || [];
                var run = function () {
                    while (queue.length) {
                        queue.shift()();
                    }
                };

                queue.push(function () {
                    <?= $onLoadCode ?>;
                });

                if (window.init_dump) {
                    run();
                } else if (!queue.loading) { // Varios dumps en la misma página comparten una sola carga
                    queue.loading = true;

                    var link = document.createElement('link');
                    link.rel = 'stylesheet';
                    link.href = '<?= $staticURL ?>/dump.css';
                    document.head.append(link);

                    var script = document.createElement('script');
                    script.src = '<?= $staticURL ?>/dump.js';
                    script.onload = run;
                    document.head.append(script);
                }
            })();
        </script>
        <noscript>
            <link rel="stylesheet" href="<?= $staticURL ?>/dump.css">
        </noscript>
        <?php

        return ob_get_clean();
    }

    public static function htmlAttributes(string|array $attributes = ''): string
    {
        if (is_array($attributes)) {
            $atts = '';
            foreach ($attributes as $key => $val) {
                if (is_array($val)) {
                    $val = implode($key == 'style' ? ';' : ' ', array_filter($val));
                } elseif ($val === false) {
                    continue;
                } elseif ($val === true) { // XHTML compatibility
                    $val = $key;
                }

                $atts .= " {$key}=\"{$val}\"";
            }
            return $atts;
        }
        return $attributes;
    }

    public static function htmlElement(string $tagName, array|string $attributes, array|string|null $content = null): string
    {
        // Check input data
        if (!isset($content)) {
            if (is_array($attributes)) {
                return '<' . $tagName . self::htmlAttributes($attributes) . ' />';
            } else {
                $content = $attributes;
                $attributes = null;
            }
        }

        // Prepare content
        if (is_array($content)) {
            $contentHTML = [];
            foreach ($content as $childElement) {
                if (is_array($childElement)) {
                    $contentHTML[] = self::htmlElement(
                            $childElement[0],
                            $childElement[1],
                            count($childElement) > 2 ? $childElement[2] : null,
                    );
                } else {
                    if (!empty($childElement)) {
                        $contentHTML[] = $childElement;
                    }
                }
            }
            $content = implode('', $contentHTML);
        }

        // Build element
        if (empty($attributes)) {
            return "<{$tagName}>{$content}</{$tagName}>";
        } else {
            return "<{$tagName}" . self::htmlAttributes($attributes) . ">{$content}</{$tagName}>";
        }
    }
}
