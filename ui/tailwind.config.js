const colors = ['halo','hand','flare','ash','pewter','bone','glow','lead','abyss','midnight']
module.exports = {
  content: ['./*.tsx','./pulse/*.tsx'],
  theme: {extend: {
    colors: Object.fromEntries(colors.map(key => [key, 'var(--'+key+')'])),
    fontFamily: {sans:'var(--jura)', mono:'var(--mono)'}
  }}
}
