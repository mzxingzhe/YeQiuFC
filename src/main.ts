import './styles.css';
import { CampusFifaApp } from './ui/app';

const root = document.getElementById('app');
if (root) {
  new CampusFifaApp(root);
}
