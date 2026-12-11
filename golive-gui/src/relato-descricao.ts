// Descricao minima do relato de problema, usada pelas duas janelas que mandam relato (janela principal e diagnostico).
// Relato sem descricao nao da para investigar: alguns chegavam pela API so com o titulo e a tabela, e o diagnostico
// mandava um texto de exemplo no lugar. Fica num modulo so para os testes conferirem a regra e a mensagem, e nao o
// texto do main.ts ou do index.html (que quebrava com qualquer reformatacao).
export const MIN_DESCRICAO = 10;

export type JanelaDoRelato = 'principal' | 'diagnostico';

const MENSAGEM: Record<JanelaDoRelato, string> = {
  principal: 'Conte em uma frase o que aconteceu (o que você fez e o que apareceu).',
  diagnostico: 'Conte em uma frase o que aconteceu antes de reportar.',
};

/** Mensagem para mostrar quando a descricao e curta demais; null quando o relato pode ser enviado. */
export function problemaNaDescricao(texto: string | null | undefined, janela: JanelaDoRelato): string | null {
  return (texto ?? '').trim().length < MIN_DESCRICAO ? MENSAGEM[janela] : null;
}
