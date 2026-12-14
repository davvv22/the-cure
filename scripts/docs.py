# Generates public/docs.html from docs/API.md (run: python3 scripts/docs.py)
import html, re
out, code, table = [], None, []
def inline(s): return re.sub(r'`([^`]+)`', r'<code>\1</code>', html.escape(s, quote=False))
def flush():
    if table:
        rows = [[c.strip() for c in r.strip('|').split('|')] for r in table if not re.match(r'^\|[-| ]+\|$', r)]
        out.append('<div class="scroll"><table>' + ''.join('<tr>' + ''.join(f'<td>{inline(c)}</td>' for c in r) + '</tr>' for r in rows) + '</table></div>')
        table.clear()
for line in open('docs/API.md', encoding='utf-8').read().split('\n'):
    if line.startswith('```'):
        if code is None: flush(); code = []
        else: out.append('<pre>' + html.escape('\n'.join(code), quote=False) + '</pre>'); code = None
    elif code is not None: code.append(line)
    elif line.startswith('|'): table.append(line)
    else:
        flush()
        if line.startswith('#'):
            n = len(line) - len(line.lstrip('#')); out.append(f'<h{n}>{inline(line[n:].strip())}</h{n}>')
        elif line.strip(): out.append(f'<p>{inline(line)}</p>')
flush()
open('public/docs.html', 'w', encoding='utf-8').write('<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>API · Davvv Pay</title><link rel="stylesheet" href="/style.css"></head><body><div class="doc"><p><a href="/">← Dashboard</a></p>\n' + '\n'.join(out) + '\n</div></body></html>\n')
