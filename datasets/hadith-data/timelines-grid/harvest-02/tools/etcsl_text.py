import re, html, sys

text = open(sys.argv[1], encoding='utf-8', errors='replace').read()
text = re.sub(r'<script.*?</script>|<style.*?</style>', '', text, flags=re.S)
text = re.sub(r'<[^>]+>', ' ', text)
text = html.unescape(text)
text = re.sub(r'\s+', ' ', text)
start = text.find('1-8 ')
text = text[start:]
end = text.find('Top | Home')
if end > 0:
    text = text[:end]
text = re.sub(r' (\d+(?:-\d+)?) (?=[A-Z(])', lambda m: '\n' + m.group(1) + ' ', ' ' + text)
print(text.strip())
