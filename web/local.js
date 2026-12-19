const iconPath = (name) => 'icons/' + name + '.svg'
async function loadCities() {
  return (await fetch('cities.json')).json()
}

// Browser engine begins here.
const localEngine = import('../khagola.mjs').then(async ({ createKhagola }) =>
  createKhagola(await (await fetch('../generated/kala.wasm')).arrayBuffer())
)
async function localChart(payload) {
  const result = JSON.parse((await localEngine).request(JSON.stringify(payload)))
  if (result.error) throw Error(result.error)
  return result
}
