<script setup lang="ts">
interface SupportedClient {
  id: string
  name: string
  subtitle: string
  badge: string
  logo: string
  group: 'official' | 'mod'
  accent?: 'discord' | 'phoenix' | 'sunbird' | 'default'
}

const officialClients: SupportedClient[] = [
  {
    id: 'discord-electron',
    name: 'Discord Oficial',
    subtitle: 'Stable · PTB · Canary',
    badge: 'Electron',
    logo: '/logos/discord.png',
    group: 'official',
    accent: 'discord',
  },
  {
    id: 'discord-phoenix',
    name: 'Discord Phoenix',
    subtitle: 'Novo cliente nativo',
    badge: 'Nativo · Rust',
    logo: '/logos/discord.png',
    group: 'official',
    accent: 'phoenix',
  },
]

const modClients: SupportedClient[] = [
  {
    id: 'sunbird',
    name: 'Sunbird',
    subtitle: 'Plugin nativo para Phoenix',
    badge: 'Rust · QuickJS',
    logo: '/logos/sunbird.png',
    group: 'mod',
    accent: 'sunbird',
  },
  {
    id: 'vencord',
    name: 'Vencord',
    subtitle: 'Suportado pela GUI v2',
    badge: 'Mod',
    logo: '/logos/vencord.png',
    group: 'mod',
  },
  {
    id: 'equicord',
    name: 'Equicord',
    subtitle: 'Suportado pela GUI v2',
    badge: 'Mod',
    logo: '/logos/equicord.png',
    group: 'mod',
  },
  {
    id: 'vesktop',
    name: 'Vesktop',
    subtitle: 'Cliente desktop Vencord',
    badge: 'Electron',
    logo: '/logos/vesktop.png',
    group: 'mod',
  },
  {
    id: 'equibop',
    name: 'Equibop',
    subtitle: 'Cliente desktop Equicord',
    badge: 'Electron',
    logo: '/logos/equibop.png',
    group: 'mod',
  },
  {
    id: 'legcord',
    name: 'Legcord',
    subtitle: 'Cliente alternativo',
    badge: 'Electron',
    logo: '/logos/legcord.png',
    group: 'mod',
  },
  {
    id: 'rustcord',
    name: 'RustCord',
    subtitle: 'Cliente nativo leve em Rust',
    badge: 'Nativo · Rust',
    logo: '/logos/rustcord.png',
    group: 'mod',
    accent: 'phoenix',
  },
]
</script>

<template>
  <section class="section site-container supported-section" aria-labelledby="supported-discords-title">
    <div class="section-heading">
      <div>
        <span class="eyebrow">COMPATIBILIDADE ATUAL</span>
        <h2 id="supported-discords-title">Funciona nos Discords oficiais e nos mods.</h2>
      </div>
      <p>
        A GUI v2 isola o Discord Electron e seus clientes alternativos; para o novo cliente nativo em Rust (Discord Phoenix), já oferecemos o plugin dedicado para Sunbird.
      </p>
    </div>

    <div class="supported-groups">
      <div class="supported-group">
        <span class="supported-group__label">Discords oficiais · Electron e Nativo Rust</span>
        <div class="supported-grid supported-grid--official">
          <article
            v-for="client in officialClients"
            :key="client.id"
            class="client-card"
            :class="client.accent ? `client-card--${client.accent}` : undefined"
          >
            <span class="client-card__logo">
              <img
                class="client-card__logo-img"
                :src="client.logo"
                :alt="`Logo oficial ${client.name}`"
                width="34"
                height="34"
                draggable="false"
              />
            </span>
            <div class="client-card__copy">
              <div class="client-card__head">
                <strong>{{ client.name }}</strong>
                <span class="client-card__badge">{{ client.badge }}</span>
              </div>
              <small>{{ client.subtitle }}</small>
            </div>
          </article>
        </div>
      </div>

      <div class="supported-group">
        <span class="supported-group__label">Mods e clientes compatíveis</span>
        <div class="supported-grid supported-grid--mods">
          <article
            v-for="client in modClients"
            :key="client.id"
            class="client-card"
            :class="client.accent ? `client-card--${client.accent}` : undefined"
          >
            <span class="client-card__logo">
              <img
                class="client-card__logo-img"
                :src="client.logo"
                :alt="`Logo oficial ${client.name}`"
                width="34"
                height="34"
                draggable="false"
              />
            </span>
            <div class="client-card__copy">
              <div class="client-card__head">
                <strong>{{ client.name }}</strong>
                <span class="client-card__badge">{{ client.badge }}</span>
              </div>
              <small>{{ client.subtitle }}</small>
            </div>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>
