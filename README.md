# Casa Linda Poker

<p align="center">
  <img src="assets/casa-linda-poker.webp" alt="Logo de Casa Linda Poker" width="640">
</p>

Una app para organizar nuestras partidas de póker entre amigos. La usamos para repartir fichas, anotar las recompras y cerrar la mesa sabiendo cuánto ganó o perdió cada uno.

También podés consultar el historial, ver tu balance y repartir el pozo cuando hay varios all-ins.

[Entrar a Casa Linda Poker](https://casalindapoker.com)

## Cómo funciona por dentro

La interfaz está hecha con React y TypeScript. Los repartos de fichas se calculan en tu navegador. Cuando un administrador guarda una partida, el servidor la registra en Cloudflare D1 para que después aparezca en el historial.
