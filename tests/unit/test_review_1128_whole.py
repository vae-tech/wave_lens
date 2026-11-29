"""The review of 2026-11-28 (docs/reviews/review-2026-11-28-global), the whole: the site as GitHub Pages serves it (the
top of master, built by Jekyll while there is no .nojekyll), the pages' links and assets, the page's file picker, the
fonts asked of another host before the scripts, the test scripts read by the Python of now without a warning. A check of a
known bug is an expectedFailure with its id; the others hold now and guard what no other test reads (the guides' links)."""
import os, re, subprocess, unittest, warnings
from html.parser import HTMLParser

from tests.unit import helpers as H


def read(*p):
    with open(os.path.join(H.ROOT, *p), encoding='utf-8') as f:
        return f.read()


def site_pages():
    """the pages of the site: the root, the guides, the demo, the reference, the viewer"""
    guides = sorted(f for f in os.listdir(os.path.join(H.ROOT, 'docs', 'guides')) if f.endswith('.html'))
    return ['index.html', 'docs/axi4.html', 'docs/index.html', 'wavelens/viewer.html'] + ['docs/guides/' + f for f in guides]


class Refs(HTMLParser):
    """the href / src of a page's elements (not of the HTML it shows as text), each with its line; its ids"""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.refs, self.ids, self.head, self.order = [], set(), False, []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if a.get('id'):
            self.ids.add(a['id'])
        if a.get('name') and tag == 'a':
            self.ids.add(a['name'])
        for k in ('href', 'src'):
            if a.get(k):
                self.refs.append((self.getpos()[0], tag, a[k]))
        if tag == 'link' and 'stylesheet' in (a.get('rel') or '').split() and a.get('href'):
            self.order.append(('css', a['href'], a))
        if tag == 'script' and (a.get('src') or not a.get('type')):
            self.order.append(('js', a.get('src') or '', a))


def refs(page):
    p = Refs()
    p.feed(read(*page.split('/')))
    return p


def tracked():
    r = subprocess.run(['git', 'ls-files'], cwd=H.ROOT, capture_output=True, text=True)
    return set(r.stdout.split('\n')) if r.returncode == 0 and r.stdout else None


LOCAL = re.compile(r'^(?![a-zA-Z][a-zA-Z0-9+.-]*:|//|#)')   # a path of the site: no scheme, no other host, not an anchor alone


class Site(unittest.TestCase):
    def test_every_link_and_asset_is_a_tracked_file(self):
        """a page's relative href / src is a file of the repository, spelled as it is (the site's server tells A from a),
        and its #anchor an id of the page it names: test_repo.test_site_root reads the root's links only"""
        files = tracked()
        if files is None:
            H.skip(self, 'not a git checkout', built=False)
        bad, seen = [], {}
        for page in site_pages():
            for line, tag, u in refs(page).refs:
                if not LOCAL.match(u):
                    continue
                path, _, frag = u.partition('#')
                path = path.split('?')[0]
                to = os.path.normpath(os.path.join(os.path.dirname(page), path)).replace(os.sep, '/')
                if to.startswith('..'):
                    bad.append(f'{page}:{line}: {u}: outside the site')
                elif to not in files and not (to + '/index.html' in files):
                    bad.append(f'{page}:{line}: {u}: no such tracked file')
                elif frag and to.endswith('.html') and '=' not in frag and frag != 'top':
                    if to not in seen:
                        seen[to] = refs(to).ids
                    if frag not in seen[to]:
                        bad.append(f'{page}:{line}: {u}: no id "{frag}" in {to}')
        self.assertEqual(bad, [])

    # B-33 (review 2026-11-28), fixed: this guards it
    def test_no_link_to_markdown_while_jekyll_builds_the_site(self):
        """GitHub Pages builds a branch with Jekyll unless a .nojekyll is at its top: a .md becomes a .html and the .md
        itself is not served, so a link to ../USAGE.md is a 404 on the site (it works from a clone, file://)"""
        if os.path.exists(os.path.join(H.ROOT, '.nojekyll')):
            return
        md = [f'{page}:{line}: {u}' for page in site_pages() for line, tag, u in refs(page).refs
              if tag == 'a' and LOCAL.match(u) and re.search(r'\.md([#?]|$)', u)]
        self.assertEqual(md, [])

    def test_nothing_the_site_needs_is_left_out_by_jekyll(self):
        """Jekyll leaves out what starts with _ . # or ends with ~ (and vendor/bundle …): no page asks for such a path"""
        bad = [f'{page}:{line}: {u}' for page in site_pages() for line, tag, u in refs(page).refs if LOCAL.match(u)
               and any(re.match(r'[_.#]', s) and s not in ('.', '..') or s.endswith('~')
                       for s in os.path.normpath(os.path.join(os.path.dirname(page), u.split('#')[0].split('?')[0])).split(os.sep))]
        self.assertEqual(bad, [])

    # B-34 (review 2026-11-28), fixed: this guards it
    def test_no_stylesheet_of_another_host_in_the_way_of_the_viewer(self):
        """a <link rel=stylesheet> of another host holds the first paint and every script after it until it answers or
        the connection gives up: behind a firewall that drops the packets (no answer, no refusal) wavelens/viewer.html
        opened from file:// has no viewer for more than 45 s (measured). A stylesheet that waits for nothing has
        media="print" (set to all by its onload) or stands after the scripts."""
        bad = []
        for page in ('wavelens/viewer.html', 'docs/axi4.html', 'docs/index.html', 'docs/guides/index.html'):
            order = refs(page).order
            for i, (kind, u, a) in enumerate(order):
                if kind == 'css' and re.match(r'(https?:)?//', u) and a.get('media') != 'print' and any(k == 'js' for k, _, _ in order[i:]):
                    bad.append(f'{page}: {u[:48]}…')
        tpl = read('tools', 'mkhtml.py')   # the pages mkhtml.py builds
        if re.search(r'<link rel="stylesheet" href="https://fonts\.googleapis\.com[^>]*>', tpl) and not re.search(
                r'<link rel="stylesheet" href="https://fonts\.googleapis\.com[^>]*media="print"', tpl):
            bad.append('tools/mkhtml.py: the template of every built page')
        self.assertEqual(bad, [])


class Picker(unittest.TestCase):
    # B-32 (review 2026-11-28), fixed: this guards it
    def test_the_dump_picker_offers_what_the_page_reads(self):
        """Open… where the browser has showOpenFilePicker (Chrome, Edge): the dialog lists the kinds of its `types`, so an
        FST, which wavelens/viewer.html reads, is not in the list until the user picks "All files"; the <input type=file>
        of the other browsers (bar.js) names it"""
        view, bar = read('wavelens', 'src', 'view.js'), read('wavelens', 'src', 'bar.js')
        inp = re.search(r'class="dfile" accept="([^"]+)"', bar).group(1).split(',')
        call = re.search(r"showOpenFilePicker\(\{ id: 'wavelens-dump',(.*?)\}\);", view, re.S).group(1)
        offered = re.findall(r"'(\.\w+)'", call)
        self.assertEqual(sorted(set(inp) - set(offered)), [], f'the picker offers {offered}, the input {inp}')


class Scripts(unittest.TestCase):
    # B-36 (review 2026-11-28), fixed: this guards it
    def test_the_python_of_now_reads_every_script_without_a_warning(self):
        """an invalid escape in a string is a SyntaxWarning since Python 3.12 (said at every run of the smoke without a
        bytecode cache: PYTHONDONTWRITEBYTECODE) and is to be an error in a later one: the smoke would not start"""
        bad = []
        for d in ('tests', 'tests/unit', 'tools', 'python', 'sva/wasm', 'examples/cocotb_apb'):
            for f in sorted(os.listdir(os.path.join(H.ROOT, d))):
                if f.endswith('.py'):
                    with warnings.catch_warnings(record=True) as w:
                        warnings.simplefilter('always')
                        compile(read(d, f), f, 'exec', dont_inherit=True)
                    bad += [f'{d}/{f}:{x.lineno}: {x.message}' for x in w if issubclass(x.category, (SyntaxWarning, DeprecationWarning))]
        self.assertEqual(bad, [])


if __name__ == '__main__':
    unittest.main()
