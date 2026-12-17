export default {
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/__tests__'],
  testMatch: ['**/*.test.js'],
  moduleFileExtensions: ['js', 'json'],
  transform: {},
  setupFilesAfterEnv: ['<rootDir>/__tests__/setup.js'],
  collectCoverageFrom: [
    'components/**/*.js',
    'services/**/*.js',
    'auth-service.js',
    'auth-config.js',
    '!**/__tests__/**'
  ],
  coverageDirectory: 'coverage',
  verbose: true,
  injectGlobals: true,
  moduleNameMapper: {
    // #205: the parity test loads the server's floor-plan check, which imports
    // @xmldom/xmldom; resolve it from admin's own dev dependencies so the admin
    // suite runs without lambda/node_modules (CI and the deploy broker).
    '^@xmldom/xmldom$': '<rootDir>/node_modules/@xmldom/xmldom',
    '^../i18n\\.js\\?v=\\d+$': '<rootDir>/__tests__/mocks/i18n.js',
    '^../../i18n\\.js\\?v=\\d+$': '<rootDir>/__tests__/mocks/i18n.js',
    '^../auth-guard\\.js\\?v=\\d+$': '<rootDir>/__tests__/mocks/auth-guard.js',
    '^../services/data-model\\.js$': '<rootDir>/services/data-model.js',
    '^./data-model\\.js$': '<rootDir>/services/data-model.js'
  }
};
