
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

// ---------------------------------------------------------------- ajustes
const VALVULAS = 6        // mínimo de válvulas; completa com zeros à esquerda
const ROTULO = 'COMMITS'  // texto da plaqueta
const CICLO = 20          // segundos entre um giro dos dígitos e o próximo
const OCULTAR = ['HTML', 'CSS'] // linguagens que não entram no card
const API = process.env.GITHUB_GRAPHQL_URL ?? 'https://api.github.com/graphql'

// ---------------------------------------------------------------- dados
async function graphql(query, variables) {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error('Defina GITHUB_TOKEN (a API GraphQL exige autenticação).')
  const res = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) throw new Error(`GitHub respondeu ${res.status}: ${await res.text()}`)
  const { data, errors } = await res.json()
  if (errors?.length) throw new Error(errors.map((e) => e.message).join('; '))
  return data
}

// A API só aceita janelas de até 1 ano, então soma ano a ano (tudo numa consulta só).
async function totalDeCommits(login) {
  const { user } = await graphql(
    'query($login: String!) { user(login: $login) { contributionsCollection { contributionYears } } }',
    { login },
  )
  const anos = user.contributionsCollection.contributionYears
  if (!anos.length) return 0
  const campos = anos.map(
    (a) => `a${a}: contributionsCollection(from: "${a}-01-01T00:00:00Z", to: "${a}-12-31T23:59:59Z") { totalCommitContributions }`,
  )
  const r = await graphql(`query($login: String!) { user(login: $login) { ${campos.join(' ')} } }`, { login })
  // Aparece no log do Action, para conferir com o seu perfil ano a ano.
  for (const a of anos) console.log(`${a}: ${r.user[`a${a}`].totalCommitContributions} commits`)
  return Object.values(r.user).reduce((soma, c) => soma + c.totalCommitContributions, 0)
}

// Só repositórios públicos e próprios (sem forks), para o card nunca expor algo privado.
async function dadosDoPerfil(login) {
  const { user } = await graphql(
    `query($login: String!) { user(login: $login) {
      pullRequests { totalCount }
      contributionsCollection { totalCommitContributions }
      repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, orderBy: { field: PUSHED_AT, direction: DESC }) {
        totalCount
        nodes { stargazerCount languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
      }
    } }`,
    { login },
  )
  const porNome = new Map()
  for (const repo of user.repositories.nodes) {
    for (const { size, node } of repo.languages.edges) {
      if (OCULTAR.includes(node.name)) continue
      const l = porNome.get(node.name) ?? { nome: node.name, cor: node.color ?? '#8d7a70', bytes: 0 }
      l.bytes += size
      porNome.set(node.name, l)
    }
  }
  return {
    numeros: [
      ['Repositórios', user.repositories.totalCount],
      ['Commits em 1 ano', user.contributionsCollection.totalCommitContributions],
      ['Pull requests', user.pullRequests.totalCount],
      ['Estrelas', user.repositories.nodes.reduce((soma, r) => soma + r.stargazerCount, 0)],
    ],
    linguagens: [...porNome.values()].sort((a, b) => b.bytes - a.bytes),
  }
}

const EXEMPLO = {
  numeros: [['Repositórios', 18], ['Commits em 1 ano', 412], ['Pull requests', 37], ['Estrelas', 9]],
  linguagens: [['Java', '#b07219', 38], ['TypeScript', '#3178c6', 27], ['Python', '#3572A5', 17], ['C++', '#f34b7d', 9], ['Pascal', '#E3F171', 6], ['Rust', '#dea584', 3]]
    .map(([nome, cor, bytes]) => ({ nome, cor, bytes })),
}

// ---------------------------------------------------------------- desenho
// Cada dígito é um arame numa caixa de 44x76, como os cátodos de verdade.
const SEIS = 'M34 0C16 12 1 32 1 53C1 67 9 76 22 76S43 67 43 53S35 31 22 31C12 31 4 38 2 47'
const DIGITOS = [
  'M22 0C8 0 1 14 1 38S8 76 22 76S43 62 43 38S36 0 22 0Z',
  'M11 13L24 0V76',
  'M2 19C2 7 10 0 22 0S42 8 42 20C42 37 21 49 2 76H43',
  'M3 0H41L20 29C34 28 43 38 43 52C43 67 34 76 21 76C10 76 3 70 1 60',
  'M33 76V0L0 54H44',
  'M39 0H8L4 35C9 30 15 27 22 27C35 27 43 37 43 51C43 66 34 76 21 76C10 76 3 70 1 61',
  SEIS,
  'M1 0H43C30 22 20 46 17 76',
  'M22 35C11 35 4 28 4 18S11 0 22 0S40 8 40 18S33 35 22 35C9 35 1 44 1 56S9 76 22 76S43 68 43 56S35 35 22 35Z',
  SEIS, // o 9 é o 6 girado 180 graus
]
// Ordem de empilhamento dentro da válvula (trás -> frente).
const PILHA = [1, 6, 2, 7, 5, 0, 4, 9, 8, 3]

const LARG = 84, ALT = 168, VAO = 8, VAO_MILHAR = 30, MARGEM = 34, TOPO = 20
const n = (v) => +v.toFixed(2)

// Instantes em que a válvula i troca de dígito: gira rápido, desacelera e trava no final.
function giro(i, final) {
  const trava = 2.1 + i * 0.42
  const trocas = [[trava, final]]
  let t = trava, d = final, passo = 0.3
  while (t - passo > 0.5) {
    t -= passo
    d = (d + 9) % 10
    trocas.unshift([t, d])
    passo = Math.max(0.1, passo * 0.78)
  }
  return trocas
}

// Um @keyframes por cátodo: opacidade ao longo do ciclo, com um leve esmaecer do neon.
function quadros(nome, i, d, final) {
  const trocas = giro(i, final)
  const aceso = []
  if (d === final) aceso.push([0, trocas[0][0]])
  trocas.forEach(([t, dig], k) => {
    if (dig === d) aceso.push([t, trocas[k + 1]?.[0] ?? CICLO])
  })
  if (!aceso.length) return null
  const pct = (t) => `${n((t / CICLO) * 100)}%`
  const sobe = 0.03, desce = 0.07
  const p = []
  if (aceso[0][0] > 0) p.push('0%{opacity:0}')
  for (const [a, b] of aceso) {
    if (a > 0) p.push(`${pct(a)}{opacity:0}`)
    p.push(`${pct(a > 0 ? a + sobe : 0)}{opacity:1}`)
    p.push(`${pct(b)}{opacity:1}`)
    if (b < CICLO) p.push(`${pct(b + desce)}{opacity:0}`)
  }
  if (aceso.at(-1)[1] < CICLO) p.push('100%{opacity:0}')
  return `@keyframes ${nome}{${p.join('')}}`
}

export function gerarSvg(total) {
  const texto = String(total).padStart(VALVULAS, '0')
  const css = []
  const valvulas = []
  const neons = []
  const base = TOPO + ALT

  let x = MARGEM
  ;[...texto].forEach((c, i) => {
    const final = Number(c)
    const restantes = texto.length - i
    if (i > 0) {
      if (restantes % 3 === 0) {
        neons.push(`<use href="#neon" x="${x + VAO_MILHAR / 2}" y="${base}"/>`)
        x += VAO_MILHAR
      } else x += VAO
    }
    const luzes = PILHA.map((d, z) => {
      const nome = `t${i}d${d}`
      const k = quadros(nome, i, d, final)
      if (!k) return ''
      css.push(k, `.${nome}{animation-name:${nome}}`)
      return `<use href="#l${d}" y="${n((z - 4.5) * 0.35)}" class="l ${nome}${d === final ? ' f' : ''}"/>`
    }).join('')
    valvulas.push(
      `<g transform="translate(${x} ${TOPO})"><use href="#fundo"/>` +
      `<ellipse class="halo" style="animation-delay:-${n(i * 1.7)}s" cx="42" cy="88" rx="41" ry="62" fill="url(#halo)"/>` +
      `<g transform="translate(20 50)">${luzes}</g><use href="#frente"/></g>`,
    )
    x += LARG
  })

  const W = x + MARGEM
  const H = base + 74
  const meio = W / 2
  const veios = [9, 17, 24, 33, 41, 48].map((y, k) =>
    `<path d="M10 ${base + y}C${n(W * 0.25)} ${base + y + (k % 2 ? 4 : -3)} ${n(W * 0.6)} ${base + y + (k % 3 ? -3 : 4)} ${W - 10} ${base + y + (k % 2 ? -1 : 2)}"/>`).join('')

  const arame = DIGITOS.map((p, d) => `<path id="d${d}" d="${p}"${d === 9 ? ' transform="rotate(180 22 38)"' : ''}/>`).join('')
  const luz = DIGITOS.map((_, d) =>
    `<g id="l${d}" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    [[17, '#ff4a00', 0.07], [12, '#ff5200', 0.11], [8, '#ff5f08', 0.2], [5, '#ff7a1c', 0.55], [2.9, '#ffa04a', 1], [1.2, '#ffe6bd', 1]]
      .map(([w, cor, o]) => `<use href="#d${d}" stroke="${cor}" stroke-width="${w}" stroke-opacity="${o}"/>`).join('') +
    '</g>').join('')
  const apagados = PILHA.map((d, z) => `<use href="#d${d}" y="${n((z - 4.5) * 0.35)}"/>`).join('')
  const vidro = 'M6 160V46C6 24 22 12 38 9C40 8 40 4 42 1C44 4 44 8 46 9C62 12 78 24 78 46V160Z'

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t">
<title id="t">${total} commits</title>
<style>
.l{opacity:0;animation:${CICLO}s linear infinite}.f{opacity:1}
.halo{animation:respira 5.3s ease-in-out infinite}
@keyframes respira{0%,100%{opacity:.92}37%{opacity:1}52%{opacity:.86}58%{opacity:.97}}
${css.join('\n')}
@media (prefers-reduced-motion:reduce){.l,.halo{animation:none!important}}
</style>
<defs>
<linearGradient id="vidro" x2="1"><stop stop-color="#2a1c18"/><stop offset=".16" stop-color="#120c0c"/><stop offset=".84" stop-color="#0e090a"/><stop offset="1" stop-color="#261a17"/></linearGradient>
<linearGradient id="borda" x2="0" y2="1"><stop stop-color="#d9c8bd" stop-opacity=".75"/><stop offset=".5" stop-color="#8d7a70" stop-opacity=".45"/><stop offset="1" stop-color="#ff8a3c" stop-opacity=".5"/></linearGradient>
<linearGradient id="brilho" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff" stop-opacity=".03"/></linearGradient>
<linearGradient id="latao" x2="1"><stop stop-color="#4d3414"/><stop offset=".22" stop-color="#d9ac5c"/><stop offset=".38" stop-color="#f7dfa2"/><stop offset=".6" stop-color="#a87b35"/><stop offset="1" stop-color="#3f2a10"/></linearGradient>
<linearGradient id="madeira" x2="0" y2="1"><stop stop-color="#6b3d22"/><stop offset=".12" stop-color="#4e2a17"/><stop offset="1" stop-color="#2b150b"/></linearGradient>
<radialGradient id="halo"><stop stop-color="#ff6a12" stop-opacity=".42"/><stop offset=".55" stop-color="#ff4d00" stop-opacity=".15"/><stop offset="1" stop-color="#ff4d00" stop-opacity="0"/></radialGradient>
<radialGradient id="reflexo"><stop stop-color="#ff8a35" stop-opacity=".6"/><stop offset="1" stop-color="#ff5a00" stop-opacity="0"/></radialGradient>
<pattern id="tela" width="5" height="8.66" patternUnits="userSpaceOnUse"><path d="M2.5 0V1.44L5 2.89V5.77L2.5 7.22V8.66M2.5 1.44L0 2.89V5.77L2.5 7.22" fill="none" stroke="#b79a86" stroke-opacity=".2" stroke-width=".5"/></pattern>
${arame}${luz}
<g id="fundo"><path d="${vidro}" fill="url(#vidro)"/>
<path d="M14 44V152M70 44V152" stroke="#6d5a4e" stroke-width="1.6"/><path d="M14 44H70M14 140H70" stroke="#57473e" stroke-width="2.4"/>
<path d="M26 140V160M34 140V160M42 140V160M50 140V160M58 140V160" stroke="#6d5a4e" stroke-width="1.1"/>
<g transform="translate(20 50)" fill="none" stroke="#a5755a" stroke-opacity=".2" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${apagados}</g></g>
<g id="frente"><rect x="14" y="44" width="56" height="96" fill="url(#tela)"/>
<path d="${vidro}" fill="none" stroke="url(#borda)" stroke-width="1.6"/>
<path d="M12 128V50C12 35 20 25 31 20C23 29 19 38 19 52V128Z" fill="url(#brilho)"/><path d="M73 60V132" stroke="#fff" stroke-opacity=".13" stroke-width="2" stroke-linecap="round"/>
<ellipse cx="42" cy="169" rx="46" ry="9" fill="url(#reflexo)"/>
<path d="M2 155H82V168H2Z" fill="url(#latao)"/><path d="M2 156H82M2 162.500H82" stroke="#2b1a08" stroke-opacity=".5"/></g>
<g id="neon"><path d="M-6 0V-24C-6 -33 6 -33 6 -24V0Z" fill="#150d0c" stroke="url(#borda)"/><circle cy="-19" r="11" fill="url(#halo)"/><circle cy="-19" r="3.600" fill="#ff7a1c"/><circle cy="-19" r="1.900" fill="#ffe6bd"/><path d="M0 -15V-5" stroke="#6d5a4e" stroke-width="1.200"/><path d="M-8 -7H8V0H-8Z" fill="url(#latao)"/></g>
</defs>
<rect x="8" y="${base}" width="${W - 16}" height="58" rx="7" fill="url(#madeira)"/>
<g fill="none" stroke="#1c0d06" stroke-opacity=".38" stroke-width="1.1">${veios}</g>
<path d="M14 ${base + 1}H${W - 14}" stroke="#b8794b" stroke-opacity=".7" stroke-width="1.4"/>
<path d="M30 ${base + 58}h34v8a4 4 0 0 1-4 4h-26a4 4 0 0 1-4-4zM${W - 64} ${base + 58}h34v8a4 4 0 0 1-4 4h-26a4 4 0 0 1-4-4z" fill="url(#latao)"/>
<rect x="${meio - 74}" y="${base + 17}" width="148" height="27" rx="3" fill="url(#latao)"/>
<rect x="${meio - 71}" y="${base + 20}" width="142" height="21" rx="1.500" fill="none" stroke="#3f2a10" stroke-opacity=".6"/>
<text x="${meio + 2}" y="${base + 35.5}" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="14" letter-spacing="4" fill="#2b1a08">${ROTULO}</text>
${valvulas.join('\n')}
${neons.join('')}
</svg>
`
}

const esc = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

export function gerarCard({ numeros, linguagens }) {
  const W = 640, M = 30, util = W - 2 * M
  const visiveis = numeros.filter(([, v]) => v > 0) // zero não precisa aparecer
  const colunas = visiveis.map(([rotulo, v], i) => {
    const x = n(M + (util / visiveis.length) * i)
    return `<text x="${x}" y="54" class="v">${v.toLocaleString('pt-BR')}</text><text x="${x}" y="75">${rotulo}</text>`
  }).join('')

  const total = linguagens.reduce((s, l) => s + l.bytes, 0)
  const itens = linguagens.length > 6
    ? [...linguagens.slice(0, 5), { nome: 'Outras', cor: '#8d7a70', bytes: linguagens.slice(5).reduce((s, l) => s + l.bytes, 0) }]
    : linguagens
  const y0 = visiveis.length ? 102 : M
  let x = M
  const barra = itens.map((l) => {
    const w = (l.bytes / total) * util
    const r = `<rect x="${n(x)}" y="${y0}" width="${n(w)}" height="8" fill="${l.cor}"/>`
    x += w
    return r
  }).join('')
  const legenda = itens.map((l, i) => {
    const lx = n(M + (i % 3) * (util / 3)), ly = y0 + 36 + Math.floor(i / 3) * 25
    const pct = ((l.bytes / total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
    return `<circle cx="${lx + 5}" cy="${ly - 4.5}" r="5" fill="${l.cor}"/><text x="${lx + 18}" y="${ly}"><tspan class="n">${esc(l.nome)}</tspan> ${pct}%</text>`
  }).join('')
  const H = itens.length ? y0 + 36 + Math.floor((itens.length - 1) / 3) * 25 + 26 : 105
  const resumo = [...visiveis.map(([r, v]) => `${r}: ${v}`), ...itens.map((l) => l.nome)].join(', ')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t">
<title id="t">${esc(resumo)}</title>
<style>text{font:13px -apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;fill:#b5a598}.v{font-size:28px;font-weight:600;fill:#ffa04a}.n{fill:#f0e6dd;font-weight:600}</style>
<clipPath id="b"><rect x="${M}" y="${y0}" width="${util}" height="8" rx="4"/></clipPath>
<rect width="${W}" height="${H}" rx="10" fill="#140e0d"/>
${colunas}<g clip-path="url(#b)">${barra}</g>${legenda}
</svg>
`
}

// ---------------------------------------------------------------- execução
const [alvo, ...resto] = process.argv.slice(2)
const exemplo = alvo === '--valor'
const valor = exemplo ? Number(resto.shift()) : null
const [saida = 'nixie.svg', saidaCard] = resto
if (!alvo) throw new Error('Uso: node nixie.mjs <usuario> nixie.svg [perfil.svg]')
if (exemplo && (!Number.isInteger(valor) || valor < 0)) throw new Error('--valor precisa de um inteiro >= 0')

async function salvar(arquivo, svg) {
  await mkdir(dirname(arquivo), { recursive: true })
  await writeFile(arquivo, svg)
}

const total = exemplo ? valor : await totalDeCommits(alvo)
await salvar(saida, gerarSvg(total))
console.log(`${total} commits -> ${saida}`)
if (saidaCard) {
  await salvar(saidaCard, gerarCard(exemplo ? EXEMPLO : await dadosDoPerfil(alvo)))
  console.log(`card do perfil -> ${saidaCard}`)
}
