const DEFAULT_SKIP = ['bank', 'banking', 'pay', 'wallet', 'login', 'signin', 'accounts.google.com', 'password', 'checkout']
const $ = (id) => document.getElementById(id)
chrome.storage.local.get({ profile: '', skip: DEFAULT_SKIP }).then((s) => {
  $('profile').value = s.profile
  $('skip').value = s.skip.join('\n')
})
const save = () => chrome.storage.local.set({
  profile: $('profile').value.trim(),
  skip: $('skip').value.split('\n').map((x) => x.trim()).filter(Boolean),
}).then(() => { $('status').textContent = '저장했어요.' })
$('profile').addEventListener('change', save)
$('skip').addEventListener('change', save)
