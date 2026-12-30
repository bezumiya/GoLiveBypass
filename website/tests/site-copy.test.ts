import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const pages = ['index.vue', 'downloads.vue', 'instalacao.vue', 'como-funciona.vue', 'faq.vue'].map((file) => ({
  file,
  source: readFileSync(new URL(`../pages/${file}`, import.meta.url), 'utf8'),
}))
const supportedDiscords = readFileSync(new URL('../components/SupportedDiscords.vue', import.meta.url), 'utf8')

describe('copy da arquitetura do site', () => {
  it('explica WireGuard por aplicativo e seus limites', () => {
    const source = pages.map((page) => page.source).join('\n')
    for (const phrase of ['WireGuard por aplicativo', 'Só o Discord usa o túnel', 'WireSock', 'app.asar permanece vanilla']) {
      expect(source).toContain(phrase)
    }
  })

  it('não apresenta o legado como arquitetura principal', () => {
    const source = pages.map((page) => page.source).join('\n').toLowerCase()
    for (const phrase of ['gateway por uma saída alternativa', 'mídia continua direta', 'injeta direto no discord', 'proxy pública']) {
      expect(source).not.toContain(phrase)
    }
    expect(source).not.toMatch(/\bpac\b/)
  })

  it('destaca Sunbird, preparativo Phoenix, descontinuados e clientes suportados na home', () => {
    const downloads = pages.find((page) => page.file === 'downloads.vue')?.source ?? ''
    const index = pages.find((page) => page.file === 'index.vue')?.source ?? ''

    expect(downloads).toContain('GoLiveBypass para Sunbird')
    expect(downloads).toContain('Discord Phoenix')
    expect(downloads).toContain('install-sunbird.ps1')
    expect(downloads).toContain('install-sunbird.sh')
    expect(downloads).toContain('Descontinuado')
    expect(downloads).toContain('Plugin Vencord / Equicord e Standalone foram descontinuados.')

    expect(index).toContain('<SupportedDiscords />')
    for (const client of ['Discord Oficial', 'Discord Phoenix', 'Nativo · Rust', 'Sunbird', 'Vencord', 'Equicord', 'Vesktop', 'Equibop', 'RustCord']) {
      expect(supportedDiscords).toContain(client)
    }
    expect(supportedDiscords).toContain('<img')
    expect(supportedDiscords).not.toContain('<svg')
    for (const file of ['discord.png', 'sunbird.png', 'vencord.png', 'equicord.png', 'vesktop.png', 'equibop.png', 'legcord.png', 'rustcord.png']) {
      expect(existsSync(new URL(`../public/logos/${file}`, import.meta.url))).toBe(true)
    }
  })
})
