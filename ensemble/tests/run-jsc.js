// Run the ReCom tests headless with the JavaScriptCore shell that ships with macOS:
//   cd ensemble && /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc tests/run-jsc.js
// (or open tests/index.html in a browser).
load('recom.js');
load('tests/recom.test.js');
function loadState(key) {
  try {
    const meta = JSON.parse(readFile('data/' + key + '/meta.json'));
    const bytes = readFile('data/' + key + '/graph.bin', 'binary');
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    let baseline = null;
    try { baseline = JSON.parse(readFile('data/' + key + '/baseline.json')); } catch (e) { }
    return { meta, G: Recom.graphFrom(meta, buf), baseline };
  } catch (e) { return null; }
}
const r = runTests(Recom, loadState, print);
print('\n' + r.passed + ' passed, ' + r.failed + ' failed');
if (r.failed) throw new Error('tests failed');
