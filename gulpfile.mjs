import { existsSync } from 'fs'
import gulp from 'gulp'

import rollupEach from 'gulp-rollup-each'
import rollupCommon from '@rollup/plugin-commonjs'
import rollupResolve from '@rollup/plugin-node-resolve'

import { deleteAsync } from 'del'
import gulpIf from 'gulp-if'

import postcss from 'gulp-postcss'
import * as dartSass from 'sass'
import gulpSass from 'gulp-sass'
import autoprefixer from 'autoprefixer'
import concat from 'gulp-concat'
import cleanCSS from 'gulp-clean-css'

import plumber from 'gulp-plumber'

import terser from 'gulp-terser'

import zip from 'gulp-zip'

const sass = gulpSass(dartSass)

// Build-time config, kept out of the repo: a local .env for development,
// repository secrets exported as env vars in CI.
if (existsSync('.env')) {
  process.loadEnvFile('.env')
}

// Values inlined into the bundles as `process.env.<NAME>`.
const buildEnv = {
  BAIDU_APP_KEY: process.env.BAIDU_APP_KEY || ''
}

function envReplace (env) {
  const pattern = new RegExp(`process\\.env\\.(${Object.keys(env).join('|')})\\b`, 'g')
  return {
    name: 'env-replace',
    transform (code) {
      if (!pattern.test(code)) return null
      pattern.lastIndex = 0
      return {
        code: code.replace(pattern, (_, name) => JSON.stringify(env[name])),
        map: { mappings: '' }
      }
    }
  }
}

const paths = {
  scripts: {
    src: 'src/js/**/*.js',
    // Entries: `start.js` at the root plus each site folder's scripts; `lib/`
    // is shared code, bundled into the entries that import it.
    entry: ['src/js/*.js', 'src/js/*/*.js', '!src/js/lib/*.js'],
    dest: 'dist/js/'
  },
  styles: {
    src: 'src/css/**/*.scss',
    dest: 'dist/css/'
  },
  images: {
    src: 'src/img/**/*',
    dest: 'dist/img/'
  },
  copys: {
    src: ['_locales/**/*', 'background.js', 'manifest.json', 'rules/**/*'],
    dest: 'dist/'
  },
  vendor: {
    src: ['src/vendor/*.js'],
    dest: 'dist/js/'
  },
  compress: {
    src: 'dist/**/*',
    dest: 'dist/'
  }
}

const config = {
  plumberConfig: {
    errorHandler: function (err) {
      console.log(err.toString())
      this.emit('end')
    }
  },
  env: {
    dev: process.env.NODE_ENV === 'development',
    prod: process.env.NODE_ENV === 'production'
  }
}

function scripts () {
  return gulp.src(paths.scripts.entry, { sourcemaps: config.env.dev })
    .pipe(plumber(config.plumberConfig))
    .pipe(rollupEach({
      isCache: true,
      plugins: [
        envReplace(buildEnv),
        rollupCommon(),
        rollupResolve({
          browser: true
        })
      ]
    },
    {
      format: 'iife'
    }
    ))
    .pipe(gulpIf(config.env.prod, terser()))
    .pipe(gulp.dest(paths.scripts.dest, { sourcemaps: config.env.dev }))
}

function styles () {
  return gulp.src(paths.styles.src, { sourcemaps: config.env.dev })
    .pipe(plumber(config.plumberConfig))
    .pipe(sass({
      precision: 3,
      includePaths: ['.']
    }))
    .pipe(postcss([
      autoprefixer()
    ]))
    .pipe(concat('style.css'))
    .pipe(gulpIf(config.env.prod, cleanCSS()))
    .pipe(gulp.dest(paths.styles.dest, { sourcemaps: config.env.dev }))
}

function images () {
  return gulp.src(paths.images.src, { encoding: false })
    .pipe(gulp.dest(paths.images.dest, { encoding: false }))
}

function copys () {
  return gulp.src(paths.copys.src, { base: '.' })
    .pipe(gulp.dest(paths.copys.dest))
}

function copyVendor () {
  if (!existsSync('src/vendor')) {
    return Promise.resolve()
  }
  return gulp.src(paths.vendor.src)
    .pipe(gulp.dest(paths.vendor.dest))
}

export function clean () {
  return deleteAsync(['dist'])
}

function watch () {
  gulp.watch(paths.copys.src, copys)
  gulp.watch(paths.scripts.src, scripts)
  gulp.watch(paths.styles.src, styles)
}

export function compress () {
  return gulp.src(paths.compress.src, { encoding: false })
    .pipe(zip('chrome.zip'))
    .pipe(gulp.dest(paths.compress.dest))
}

export const build = gulp.parallel(scripts, styles, images, copys, copyVendor)
export const serve = gulp.series(clean, build, watch)
export const publish = gulp.series(clean, build, compress)
