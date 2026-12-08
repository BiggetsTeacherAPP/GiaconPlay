-- Giacon Play — carteira unica da Conta G3
-- saldo_milesimos: saldo em MILESIMOS de G3C (inteiro, para nunca dar erro de arredondamento).
-- Ex.: 12,345 G3C = 12345. Exibe dividindo por 1000.
create table if not exists usuarios (
  google_sub       text primary key,
  email            text,
  nome             text,
  saldo_milesimos  bigint not null default 0,
  criado_em        timestamptz not null default now()
);

-- historico de movimentacoes do saldo (credito, debito, cashback, queima)
create table if not exists movimentos (
  id            bigserial primary key,
  google_sub    text not null references usuarios(google_sub),
  tipo          text not null,          -- compra | cashback | premio | gasto | queima
  milesimos     bigint not null,        -- positivo entra, negativo sai
  app           text,                   -- de qual jogo/app veio
  criado_em     timestamptz not null default now()
);

-- amigos / favoritos do poker online (um marca o outro; mostra quem está online)
create table if not exists amigos (
  dono       text not null references usuarios(google_sub),
  amigo      text not null references usuarios(google_sub),
  criado_em  timestamptz not null default now(),
  primary key (dono, amigo)
);

-- foto de perfil (JPEG pequeno, 160x160), mostrada no poker online no lugar do boneco
alter table usuarios add column if not exists foto bytea;
