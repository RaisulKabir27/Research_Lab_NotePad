// Puts the built app on the gh-pages branch, which GitHub Pages serves.
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const origin = git(['remote', 'get-url', 'origin'])
const version = git(['rev-parse', '--short', 'HEAD'])
const [name, email] = [git(['log', '-1', '--format=%an']), git(['log', '-1', '--format=%ae'])]
rmSync('dist/.git', { recursive: true, force: true })
git(['init', '-q', '-b', 'gh-pages'], 'dist')
git(['add', '-A'], 'dist')
git(
  ['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '-q', '-m', `Publish ${version}`],
  'dist',
)
git(['push', '-q', '--force', origin, 'gh-pages'], 'dist')
rmSync('dist/.git', { recursive: true, force: true })
console.log('Published. GitHub Pages needs a minute or two to show the new version.')
