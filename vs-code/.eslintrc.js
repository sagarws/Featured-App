module.exports = {
  root: true,
  extends: '@react-native',
  rules: {
    // `void promise` marks intentionally un-awaited promises.
    'no-void': ['warn', { allowAsStatement: true }],
  },
  overrides: [
    {
      // React Navigation's documented global type augmentation.
      files: ['src/navigation/types.ts'],
      rules: { '@typescript-eslint/no-namespace': 'off', '@typescript-eslint/no-empty-interface': 'off' },
    },
  ],
};
