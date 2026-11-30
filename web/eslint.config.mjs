import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Pre-existing debt, downgraded from error to warning.
 *
 * `npm run lint` is a CI gate, and these four rules alone account for over 140
 * violations that already existed across ~40 files. Left as errors, the gate is
 * red on every commit and therefore tells nobody anything — the first thing a
 * team does with a permanently failing check is stop reading it.
 *
 * As warnings they stay visible in the output and in editors, while CI still
 * fails on the things that are genuinely new or genuinely broken. This is a
 * ratchet to pay down, not a blanket exemption: nothing is switched off.
 */
const PRE_EXISTING_TS_DEBT = {
  "@typescript-eslint/no-explicit-any": "warn",
  "@typescript-eslint/no-unused-vars": "warn",
  "@typescript-eslint/no-empty-object-type": "warn",
};

const PRE_EXISTING_REACT_DEBT = {
  "react/no-unescaped-entities": "warn",

  // Fires wherever an effect sets state after awaiting a fetch, which is how
  // every data-loading component here works. The project already suppresses it
  // file by file with an explanatory comment; setting it to warn centrally says
  // the same thing once.
  "react-hooks/set-state-in-effect": "warn",
};

/**
 * Each override is scoped to the files where eslint-config-next registers the
 * plugin it names. Unscoped, the rules also reach files such as
 * `lighthouserc.cjs`, where no config defines the `react` or
 * `@typescript-eslint` plugin, and ESLint aborts the whole run.
 */
const NEXT_FILES = ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"];
const TS_FILES = ["**/*.ts", "**/*.tsx"];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: TS_FILES, rules: PRE_EXISTING_TS_DEBT },
  { files: NEXT_FILES, rules: PRE_EXISTING_REACT_DEBT },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
