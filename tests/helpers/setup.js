import { parseCoord, hashBoard } from '../../public/js/engine.js';

/** 直接摆子（绕过行棋顺序），并把当前盘面登记进历史盘面集合 */
export function setup(game, stones, turn = 'b') {
  for (const [coord, color] of stones) {
    const p = parseCoord(coord, game.size);
    game.board[p.y * game.size + p.x] = color;
  }
  game.turn = turn;
  game.positionHashes.add(hashBoard(game.board));
  return game;
}
