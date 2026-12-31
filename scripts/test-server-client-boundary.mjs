// A server page may not hand a component function (for example a Lucide icon) to a client
// component: Next.js builds fine, then the page crashes for every signed-in user.
// This check fails if any server file under src/app passes an icon without rendering it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function findPassedIcons(fileName, source) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const first = sf.statements[0];
  if (first && ts.isExpressionStatement(first) && first.expression.text === 'use client') return [];
  const icons = new Set();
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && st.moduleSpecifier.text === 'lucide-react') {
      for (const el of st.importClause?.namedBindings?.elements ?? []) icons.add(el.name.text);
    }
  }
  // An icon inside an object only crosses over when the object is spread into a component.
  const spreads = /<[A-Z]\w*[^>]*\{\.\.\./.test(source);
  const found = [];
  const visit = (node) => {
    const value = ts.isJsxExpression(node) ? node.expression : spreads && ts.isPropertyAssignment(node) ? node.initializer : null;
    if (value && ts.isIdentifier(value) && icons.has(value.text)) {
      found.push(`${fileName}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${value.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const bad = "import { Pill } from 'lucide-react';\nconst cards = [{ icon: Pill }];\nexport default () => <><Card icon={Pill} />{cards.map((c) => <Card {...c} />)}</>;";
assert.equal(findPassedIcons('bad.tsx', bad).length, 2, 'the check must catch the original dashboard bug');
assert.equal(findPassedIcons('good.tsx', bad.replaceAll('icon: Pill', 'icon: <Pill />').replace('{Pill} />', '{<Pill />} />')).length, 0);

const files = fs
  .readdirSync('src/app', { recursive: true })
  .map((f) => path.join('src/app', String(f)))
  .filter((f) => f.endsWith('.tsx'));
const problems = files.flatMap((f) => findPassedIcons(f, fs.readFileSync(f, 'utf8')));
assert.deepEqual(problems, [], `Render the icon first, for example icon={<Pill />}:\n${problems.join('\n')}`);
console.log(`PASS: ${files.length} app files checked; no server page passes a component function to a client component.`);
