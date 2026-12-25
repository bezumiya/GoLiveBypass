---
name: GoLiveBypass Sunbird UI
description: Visual system for GoLiveBypass by PDL native dialogs and Discord Phoenix plugin chrome
colors:
  canvas-bg: "#111214"
  card-bg: "#1e1f22"
  surface-nested: "#18191c"
  control-bg: "#26282e"
  control-hover: "#2b2d31"
  border-subtle: "#2e3035"
  border-muted: "#26282d"
  accent-blurple: "#5865f2"
  accent-blurple-hover: "#4752c4"
  accent-blurple-soft: "#747ef8"
  status-success: "#23a55a"
  status-warn: "#f0b232"
  status-error: "#f23f43"
  text-primary: "#f2f3f5"
  text-secondary: "#b5bac1"
  text-muted: "#949ba4"
typography:
  title:
    fontFamily: "Sans, Segoe UI, system-ui"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  route-code:
    fontFamily: "Sans, Segoe UI, system-ui"
    fontSize: "13.5px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "normal"
  metric:
    fontFamily: "Sans, Segoe UI, system-ui"
    fontSize: "12.5px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "normal"
  micro:
    fontFamily: "Sans, Segoe UI, system-ui"
    fontSize: "10.5px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "normal"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  card-inner: "10px"
  card: "12px"
  shell: "14px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "14px"
  xl: "20px"
components:
  shell-card:
    backgroundColor: "{colors.card-bg}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.shell}"
    padding: "14px"
  route-card:
    backgroundColor: "{colors.surface-nested}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.card-inner}"
    padding: "12px 14px"
  button-primary:
    backgroundColor: "{colors.accent-blurple}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.accent-blurple-hover}"
  button-close-icon:
    backgroundColor: "{colors.control-bg}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.pill}"
    size: "24px"
  chip-filter:
    backgroundColor: "{colors.control-bg}"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
  chip-filter-active:
    backgroundColor: "{colors.accent-blurple}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
---

# Design System — GoLiveBypass Sunbird

## Overview

Sistema visual nativo do plugin `goLiveBypass-sunbird` para o **Discord Phoenix**. As janelas nativas operam em modo **Operate**: foco imediato na tarefa, superfícies escuras sem ruído decorativo, zero emojis na interface e comunicação preferencial por cards vetoriais SVG, bandeiras e telemetria numérica em tempo real.

## Colors

- **Canvas e superfícies:** `#111214` (fundo base/inputs), `#18191c` (cards internos de rota e etapas), `#1e1f22` (cartão principal da janela), `#26282e` / `#2b2d31` (controles secundários).
- **Bordas:** `1px solid #2e3035` para envoltórios e `#26282d` para cards internos em repouso.
- **Destaque único:** Blurple `#5865f2` (hover `#4752c4`, brilho ativo `#747ef8`) como cor exclusiva de ação primária, foco e etapa em execução.
- **Semântica de rede:** Verde `#23a55a` (`< 95–100 ms` / rota concluída ou vencedora), Âmbar `#f0b232` (`<= 170–180 ms`), Coral `#f23f43` (`> 180 ms` ou falha).
- **Texto:** `#f2f3f5` primário, `#b5bac1` secundário, `#949ba4` metadados.

## Typography

- Hierarquia compacta baseada na fonte sans nativa (`Sans` / `Segoe UI`):
  - Códigos de servidor (`US-FREE#51`, `MX-FREE#16`): **13.5px–18px Bold** `#f2f3f5`.
  - Métricas (`73 ms`, `54.6 Mbps`): **12.5px–13px SemiBold** `#f2f3f5` / cor semântica.
  - Metadados (`México (MX) · Mexico City · 15%`) e badges (`AUTO`, `MANUAL`, `4/6`): **10px–11.5px**.

## Layout

- Janelas sem moldura do sistema (`set_decorated(False)`) quando orientadas a cards/progresso, com margem externa `12px` sobre canvas `#111214` e cartão principal `#1e1f22` com borda `1px solid #2e3035` (`radius 14px`).
- **Topo padrão unificado:** escudo vetorial GoLiveBypass à esquerda + chip de modo (`AUTO` ou `MANUAL`), contador numérico (`4/6` ou `24`) + botão circular SVG `✕` (`24x24`) à direita.
- **Arraste e atalho:** área superior arrastável + tecla `Esc` fecha/cancela sempre.

## Elevation & Depth

- Hierarquia obtida exclusivamente por contraste tonal de superfície (`#111214` -> `#1e1f22` -> `#18191c`) e borda `1px` nítida (nunca usar sombras bloqueadas nem bordas laterais coloridas >1px).
- Estado ativo/foco realçado com borda `#5865f2` (`1.2px–1.4px`) ou `#23a55a` ao concluir rota vencedora.

## Shapes

- Escala única de cantos arredondados: `14px` (moldura principal), `12px` (cards de destaque/etapa), `10px` (cards de servidor), `8px` (inputs e medidores internos), `6px` (skeleton blocks/bandeiras grandes), `4px` (bandeiras em linha), `999px` (pills, chips e botão `✕`).

## Components

- **Skeleton Shimmer:** degradê diagonal contínuo via Cairo `LinearGradient` (nunca alternância binária/piscante de cores).
- **Cards de Rota (Manual e Automático):** superfície `#18191c` (`radius 10px`), bandeira vetorial SVG à esquerda com borda sutil `rgba(255,255,255,0.14)`, código da rota + metadados ao centro, e indicador vetorial à direita (spinner animado / check verde / `✕` coral ou barras de sinal + badge de ping).
- **Medidores e Setas:** sempre desenhados em vetor (Cairo/SVG); nunca usar caracteres Unicode (`↓`, `↑`, emojis) que possam falhar em fontes do sistema.

## Do's and Don'ts

- **Faça:** manter 100% de consistência entre a janela Automática e a janela Manual (mesmo cabeçalho com escudo + pill de modo + contador + `✕`, mesmo skeleton degradê em Cairo, mesmos cards `#18191c` com bandeiras SVG e barras vetoriais de sinal).
- **Faça:** testar compilação Python e renderização offscreen PNG para toda alteração em `prompt.rs`.
- **Não faça:** adicionar frases explicativas longas em janelas visuais de progresso/seleção, usar emojis no cromo de UI ou retornar cores/bordas fora dos tokens acima.
