// Quick engine check: node tools/harper-check.mjs
import * as harper from 'harper.js';
import { binaryInlined } from 'harper.js/binaryInlined';

const linter = new harper.LocalLinter({ binary: binaryInlined, dialect: harper.Dialect.American });
const text = '\u{1F600} Thiss sentence have an mistake. I can not beleive its true , really.';
let t0 = Date.now();
await linter.setup();
console.log('setup ms', Date.now() - t0);
t0 = Date.now();
const lints = await linter.lint(text);
console.log('lint ms', Date.now() - t0);
for (const l of lints) {
  const s = l.span();
  console.log(JSON.stringify({
    start: s.start, end: s.end, slice: text.slice(s.start, s.end), problem: l.get_problem_text(),
    kind: l.lint_kind(), pretty: l.lint_kind_pretty(), msg: l.message(),
    sugg: l.suggestions().map(x => [x.kind(), x.get_replacement_text()]),
  }));
}
