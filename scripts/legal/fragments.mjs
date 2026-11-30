// Explicit reviewed fragments, shared by collection and inventory. New fragments
// require their own source/license review; this is not a marketplace allowlist.
export const reusedFragments = [
  {
    component: {
      id: 'fragment:atomic-input@1c3155af107646c9a1d55ba4dcd284f69e2e8903',
      name: 'Atomic Input adaptation', version: '1c3155af107646c9a1d55ba4dcd284f69e2e8903',
      declaredLicense: 'MIT', direct: true, scope: 'runtime',
      locations: ['apps/backoffice/src/components/Input.tsx'],
      sourceUrl: 'https://github.com/marmelab/atomic-crm', sourceReference: '1c3155af107646c9a1d55ba4dcd284f69e2e8903',
      distribution: 'https://github.com/marmelab/atomic-crm/blob/1c3155af107646c9a1d55ba4dcd284f69e2e8903/src/components/ui/input.tsx',
    },
    noticeFile: 'apps/backoffice/public/licenses/atomic-crm.txt',
  },
  {
    component: {
      id: 'fragment:shadcn-spinner@8f04138777c1b6996e709993362a7b0a12888ecf',
      name: 'shadcn Spinner adaptation selected through 21st', version: '8f04138777c1b6996e709993362a7b0a12888ecf',
      declaredLicense: 'MIT', direct: true, scope: 'runtime', author: 'shadcn',
      locations: ['apps/backoffice/src/components/Spinner.tsx'],
      sourceUrl: 'https://github.com/shadcn-ui/ui', sourceReference: '8f04138777c1b6996e709993362a7b0a12888ecf',
      distribution: 'https://github.com/shadcn-ui/ui/blob/8f04138777c1b6996e709993362a7b0a12888ecf/apps/v4/registry/bases/base/ui/spinner.tsx',
      discoveryUrl: 'https://21st.dev/@shadcn/components/spinner',
    },
    noticeFile: 'apps/backoffice/public/licenses/shadcn-ui.txt',
    sourceFiles: [{
      path: 'docs/licensing/texts/494f71fd2733709d0e43be44e3353d9df215b370137af0195251cbdfdcc9e17b.txt',
      sha256: '494f71fd2733709d0e43be44e3353d9df215b370137af0195251cbdfdcc9e17b',
      origin: 'https://github.com/shadcn-ui/ui/blob/8f04138777c1b6996e709993362a7b0a12888ecf/apps/v4/registry/bases/base/ui/spinner.tsx',
    }],
  },
];
