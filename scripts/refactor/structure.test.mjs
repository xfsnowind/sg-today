import assert from "node:assert/strict";
import { test } from "node:test";
import { measureFunctions } from "./structure.mjs";

const SOURCE = `
export function pick(items: number[], limit: number) {
  const out = [];
  for (const item of items) {
    if (item > limit && item % 2 === 0) {
      out.push(item);
    }
  }
  return out.length ? out : null;
}

export const Card = ({ title }: { title: string }) => {
  const [open, setOpen] = useState(false);
  useEffect(() => {}, []);
  const label = useMemo(() => title.trim(), [title]);
  return <div><span>{label}</span>{open ? <b /> : null}</div>;
};
`;

const byName = (name) => measureFunctions("card.tsx", SOURCE).find((f) => f.name === name);

test("counts lines, parameters, branches and nesting depth of a function", () => {
  const { lines, params, branches, depth } = byName("pick");
  assert.deepEqual(
    { lines, params, branches, depth },
    { lines: 9, params: 2, branches: 4, depth: 2 },
  );
});

test("counts hook calls and JSX elements of a component", () => {
  const { hooks, jsx, branches } = byName("Card");
  assert.deepEqual({ hooks, jsx, branches }, { hooks: 3, jsx: 3, branches: 1 });
});

test("skips anonymous callbacks but keeps named ones", () => {
  const names = measureFunctions("card.tsx", SOURCE).map((f) => f.name);
  assert.deepEqual(names, ["pick", "Card"]);
});
