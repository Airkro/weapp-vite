import type { MonorepoConfig } from 'repoctl'

export default {
  commands: {
    release: {
      notes: { mode: 'summary' },
      qualityScripts: [
        'typecheck',
        'lint',
        'lint:style',
        'check:packages',
        'build',
        'check:packages:artifacts',
        'typecheck:e2e',
        'test:types',
        'test',
        'e2e:ci',
      ],
    },
  },
} satisfies MonorepoConfig
