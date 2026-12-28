import './styles.css';
import { Game } from './game/Game';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (!canvas) {
  throw new Error('Roadbender canvas element #game-canvas not found');
}

const game = new Game(canvas);
game.start();

window.addEventListener('beforeunload', () => {
  game.dispose();
});
