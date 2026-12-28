# Dump

Debugging tool for PHP. It shows what is inside any variable, object or exception, as an interactive HTML tree or as plain text.

Inspired by [Krumo](http://krumo.sourceforge.net/), developed by mrasnika.

![An object and an exception shown by Dump](screenshot.png)

## Features

- Interactive tree for any type of variable.
- Object reflection: private, protected and static properties, also from parent classes.
- Exceptions with message, source code, context, previous exceptions and full trace.
- Source code viewer with syntax highlighting.
- String viewer, as plain text or as an HTML preview.
- Search by name, by value and inside the source code.
- Copy any value, or a whole array or object as text.
- Full view of a dump on top of the page.
- Light and dark mode.
- Sensitive values are hidden.
- No JavaScript dependencies to install. jQuery is not needed.

## Requirements

PHP 8.5 or later. There is an old version for PHP 7 in the `php7` branch.

## Installation

```bash
composer require ideatic/dump:dev-main
```

The browser needs the files of the `assets` folder. Copy them (or link them) to a public folder of your site, and set its URL:

```php
Dump::config(
    staticURL: '/dump-static',
    specialPaths: [
        'APP_PATH' => '/home/app/www', // /home/app/www/index.php is shown as APP_PATH/index.php
    ],
    nestingLevel: 5, // How many levels of arrays and objects are shown
);
```

Copy the `assets` folder again each time you update the library: the PHP code and the assets must be from the same version.

Without Composer, include `src/Dump.php`. It loads the rest by itself.

## Usage

```php
dump($var);           // Show one or more variables
dump($user, $order);
dumpdie($var);        // Clean the output buffers, show the variable and exit
```

| Method | What it does |
| --- | --- |
| `Dump::show(...$data)` | Prints the variables as HTML. Same as `dump()` |
| `Dump::render(...$data)` | Returns the HTML |
| `Dump::renderData($name, $value)` | Returns the HTML of a variable with its name, and the file and line of the call |
| `Dump::printR($data)` | Returns plain text, useful for logs and the console |
| `Dump::backtrace()` | Returns the call stack as an array, with argument names and source code |
| `Dump::backtraceSmall()` | Returns the call stack in one line |
| `Dump::source($code, 'php')` | Returns the HTML of a piece of code with syntax highlighting |

In the browser, click a node to open or close it. Double click to open or close all its children too. You can also use the keyboard: `Tab` to move, `Enter` to open or close, and `Esc` to leave the full view.

Small dumps start open. If a page has more than 5 dumps, all of them start closed.

The colors follow the light or dark mode of the system. To always use one of them, add this to your page:

```css
html .dump {
    color-scheme: dark; /* or light */
}
```

### Plain text

```php
echo Dump::printR(['id' => 7, 'tags' => ['a', 'b']]);
```

```
[
	id: 7,
	tags: ["a", "b"]
]
```

Use `format: 'text'` for a format like the one of `print_r()`.

## Sensitive values

Values marked as sensitive are hidden. The HTML shows a lock instead, and the plain text shows `##Sensitive##`:

```php
class Credentials
{
    #[Sensitive] // Any property
    public string $token = '';

    public function __construct(
        public string $user,
        #[\SensitiveParameter] private string $password, // Property promoted in the constructor
    ) {
    }
}

// Function arguments, in exceptions and backtraces
function login(string $user, #[\SensitiveParameter] string $password): void
{
    throw new Exception('Login failed');
}
```

PHP only allows `#[\SensitiveParameter]` on parameters, so use `#[Sensitive]` for the other properties.

These values are **not** hidden:

- A property that is not promoted, even if it is filled from a sensitive parameter. Mark the property with `#[Sensitive]`.
- A secret written in the source code, if that part of the file is shown in the dump.

## Development

Open `examples/example.php` in a browser to see every type of dump:

```bash
php -S localhost:8000
```

Then go to <http://localhost:8000/examples/example.php>.

`dump.min.js` and the files in `assets/CodeMirror` are generated (except the `graynight` and `default` themes). After you change `assets/dump.js`, or the CodeMirror version in `assets/build.sh`, run:

```bash
sh assets/build.sh
```

## License

MIT
