# Giacon Play

Plataforma de jogos da G3 Company: **um login (Google) e uma carteira unica de G3C** que vale em todos os jogos (Sinuca, Truco, Domino, On the River).

O saldo e guardado em **milesimos de G3C** (inteiro), para nunca dar erro de arredondamento.

## Rodar no Railway

1. Suba este repositorio como servico no projeto `giacon-play` do Railway.
2. Adicione um banco **Postgres** no mesmo projeto.
3. Configure as variaveis de ambiente (abaixo).
4. Rode uma vez: `npm run db:init` (cria as tabelas).

## Variaveis de ambiente

| Variavel | O que e |
|---|---|
| `GOOGLE_CLIENT_ID` | Mesma chave OAuth usada no Gerente Pro (Conta G3) |
| `GOOGLE_CLIENT_SECRET` | Segredo da mesma chave |
| `PUBLIC_URL` | URL publica do servico, ex.: `https://giacon-play.up.railway.app` |
| `SESSION_SECRET` | Texto aleatorio longo (assina o cookie de sessao) |
| `DATABASE_URL` | Fornecida automaticamente pelo Postgres do Railway |

No **Google Cloud Console**, adicione o endereco de retorno na chave OAuth:
`${PUBLIC_URL}/auth/google/callback`

## Estrutura

- `server.js` — servidor Express: login Google + carteira (`/api/me`)
- `public/` — a plataforma (estante de jogos) e, depois, cada jogo
- `db/schema.sql` — tabelas `usuarios` (carteira) e `movimentos`
- `scripts/db-init.js` — cria as tabelas

## Poker online (salas com amigos)

- Pagina: `/games/poker-online.html` (link de convite: `?sala=CODIGO`)
- Servidor: `poker-online.js`, WebSocket em `/ws/poker`, ligado no `server.js`
- O servidor embaralha e decide tudo; cada navegador so recebe as proprias cartas
- Ate 6 jogadores por sala; o dono da sala escolhe se bots completam a mesa
- 30 s por jogada (tempo esgotado: passa se puder, senao desiste); all-in pede confirmacao
- Fichas de sala sao gratis (10.000), ficam so na sala e nao viram G3C, dinheiro nem servicos
- Amigos: quem entrou com o Google marca outros jogadores como amigo (tabela `amigos`), ve quem esta online / em qual sala e manda convite
- Salas ficam na memoria do servidor: um novo deploy encerra as salas abertas

## Proximos passos

- [ ] Plugar a chave do Google e testar o login
- [ ] Subir a Sinuca e o On the River como modulos em `public/`
- [ ] Debitar/creditar a carteira pelos jogos (sempre em milesimos)
