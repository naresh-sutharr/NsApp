import next from 'eslint-config-next/core-web-vitals';
import ts from 'eslint-config-next/typescript';

const config = [...next, ...ts, { ignores: ['.next/**', 'next-env.d.ts', 'public/**'] },
  // Media comes from short-lived signed or blob URLs, which the Next image optimiser cannot (and must not) cache.
  // preserve-manual-memoization only concerns the React Compiler, which this app does not enable.
  { rules: { '@next/next/no-img-element': 'off', 'react-hooks/preserve-manual-memoization': 'off' } }];
export default config;
