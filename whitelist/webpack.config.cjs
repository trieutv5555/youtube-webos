/* global __dirname */
/** Bundles src/ for the browsers of webOS 3 (Chromium 38) and later. */
const TerserPlugin = require('terser-webpack-plugin');
const webpack = require('webpack');

const version = (name) => require(`${name}/package.json`).version;

module.exports = {
  target: ['web', 'es5'],
  entry: { start: './src/start.js', main: './src/main.js' },
  output: { path: `${__dirname}/out/bundles`, clean: true },
  optimization: {
    minimizer: [
      new TerserPlugin({
        extractComments: false,
        terserOptions: { ecma: 5 }
      })
    ]
  },
  plugins: [
    // build.mjs puts the version in, which depends on that of YouTube AdFree.
    new webpack.DefinePlugin({ __VERSION__: JSON.stringify('@VERSION@') })
  ],
  module: {
    rules: [
      {
        test: /\.js$/,
        exclude: /node_modules/,
        loader: 'babel-loader',
        options: {
          babelrc: false,
          configFile: false,
          sourceType: 'unambiguous',
          presets: [
            ['@babel/preset-env', { targets: { chrome: '38' }, bugfixes: true }]
          ],
          plugins: [
            [
              '@babel/plugin-transform-runtime',
              { version: version('@babel/runtime-corejs3') }
            ],
            [
              'polyfill-corejs3',
              {
                method: 'usage-pure',
                version: version('core-js-pure'),
                // filter.js wraps the real one.
                exclude: ['es.json.parse', 'esnext.json.parse']
              }
            ]
          ]
        },
        resolve: { fullySpecified: false }
      }
    ]
  }
};
