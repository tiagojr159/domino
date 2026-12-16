# Dominó da Mesa

Jogo de dominó em duplas com bots locais e salas multiplayer. A aplicação usa PHP, JavaScript, HTML e CSS, sem banco relacional, serviços externos ou dependências para instalar.

## Instalação

1. Copie a pasta para a raiz pública do site, por exemplo `public_html/domino/` ou `C:\\xampp\\htdocs\\domino\\`.
2. Use PHP 7.4 ou superior com as extensões padrão `json` e `session`, e Apache com suporte a `.htaccess`.
3. Garanta que o PHP/Apache possa criar e gravar arquivos na pasta `storage/`. O jogo cria os arquivos JSON no primeiro acesso.
4. Abra `https://seu-site/domino/` (ou `http://localhost/domino/`).

O armazenamento fica em `storage/`, protegido por `.htaccess`; não é necessário abrir ou editar os arquivos JSON. O `flock()` em um arquivo de trava serializa as atualizações, e cada arquivo é substituído de forma atômica. Em hospedagem Linux, a pasta e os dados são criados com permissões restritas quando o sistema permite.

Se a hospedagem desativar `.htaccess` ou não oferecer PHP 7.4+, ajuste a configuração do servidor antes de publicar. Não remova as regras de bloqueio de `app/` e `storage/`.

## Como jogar

- Informe um nome e escolha uma partida solo ou multiplayer.
- No modo solo, você joga com três bots. No lobby, convide jogadores online e escolha 2, 3 ou 4 humanos. Quando o grupo atingir a quantidade escolhida, a partida começa; quem estiver aguardando também pode iniciar antes e preencher as posições restantes com bots.
- Os assentos 1 e 3 formam uma dupla; os assentos 2 e 4 formam a outra. Cada pessoa vê somente a própria mão. Bots recebem a própria mão e informações públicas da mesa.
- Cada rodada normal usa o conjunto duplo-seis: seis pedras por jogador e quatro no dorme. Não há compra do dorme.
- A maior carroça na mão abre a rodada. Se ninguém recebeu uma carroça, abre a pedra de maior soma. Se não puder jogar, passe a vez.
- Batida simples vale 1; carroça, 2; lá e ló, 3; carroça cruzada, 4. Se a mesa fechar, vence a equipe cujo jogador tiver a menor soma individual nas pedras restantes e marca 1 ponto. Se empatar, todos revelam as mãos, ninguém pontua e começa o desempate com o conjunto duplo-doze: seis pedras por jogador, o restante no dorme e abertura obrigatória com 12–12. A equipe vencedora do desempate marca 2 pontos; se ele também fechar empatado, outra rodada de desempate é distribuída.
- A equipe que alcançar a meta configurada vence a partida. O padrão é 6 pontos.

## Multiplayer e reconexão

A chamada da mesa usa WebRTC. Abra o jogo por HTTPS ou localhost. Uma pessoa toca em **Ligar** e as demais tocam em **Atender** e autorizam o microfone. Cada participante pode falar e ouvir os demais, independentemente da dupla.

Para redes que bloqueiam conexões diretas, configure no ambiente do PHP `DOMINO_TURN_URL`, `DOMINO_TURN_USERNAME` e `DOMINO_TURN_CREDENTIAL` com os dados de um servidor TURN. Use credenciais próprias para clientes WebRTC, pois o navegador precisa receber esses dados para usar o servidor.

O navegador consulta a API por `fetch()` a cada 1,3 segundo; essas consultas também renovam o heartbeat. O cookie de sessão dura sete dias e permite retomar a sala ao recarregar a página. Após 45 segundos sem heartbeat, um bot assume temporariamente as jogadas do assento desconectado; quando a mesma sessão retorna, o jogador retoma o controle.

Convites pendentes expiram em três minutos. A lista de disponibilidade considera online quem enviou heartbeat nos últimos 18 segundos. Não existe cadastro com senha: a identidade é mantida pela sessão do navegador.

## Arquivos

- `api.php`: sessão, validação CSRF e rotas AJAX.
- `app/DominoGame.php`: distribuição, turnos e transições de rodada.
- `app/DominoRules.php`: jogadas legais, passes e orientação das pedras.
- `app/ScoringService.php`: pontuação das batidas e dos fechamentos.
- `app/BotAI.php`: escolha de jogadas usando uma visão pública filtrada.
- `app/GameService.php`: criação de salas, bots, avanço de rodadas e final da partida.
- `app/LobbyService.php`: presença, convites, salas e respostas privadas por jogador.
- `app/JsonDatabase.php`: leitura, trava e gravação atômica dos arquivos JSON.
- `app/RankingService.php`: histórico e ranking persistentes.
- `assets/app.js` e `assets/style.css`: interface, responsividade, animações e sons sintetizados no navegador.
- `storage/`: dados privados criados automaticamente.

O placar persistente conta partidas, vitórias, derrotas, empates e pontos conquistados pela equipe. O ranking ordena por vitórias, pontos e quantidade de partidas.
