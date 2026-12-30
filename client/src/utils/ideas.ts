import { activeRows, hasClues, patchRow, type AiDraft } from './aiGame.ts';

/** Categories for the squares a host leaves blank. Broad enough for a mixed group, and about things that do not change. */
export const IDEAS = [
  'World Capitals', 'Rivers & Lakes', 'Islands', 'Flags of the World', 'Famous Landmarks', 'Mountains', 'Deserts', 'Ancient Egypt',
  'Ancient Rome', 'Greek Myths', 'Explorers', 'Inventors', 'Kings & Queens', 'Castles', 'Shipwrecks', 'The 1960s', 'The 1980s', 'The 1990s',
  'Animal Kingdom', 'Ocean Life', 'Birds', 'Dinosaurs', 'Bugs', 'Baby Animals', 'Dog Breeds', 'Trees & Flowers', 'The Human Body',
  'The Solar System', 'Space Firsts', 'Weather', 'Rocks & Gems', 'Kitchen Science', 'Elements', 'Math Words', 'Measurements',
  'Bread', 'Cheese', 'Spices', 'Desserts', 'Fruits', 'Breakfast', 'Noodles', 'Classic Novels', 'Shakespeare', "Children's Books", 'Fairy Tales',
  'Famous Detectives', 'Poetry', 'Classic Movies', 'Movie Quotes', 'Animated Films', 'Musicals', 'Musical Instruments', 'Famous Painters',
  'Board Games', 'Card Games', 'Olympic Sports', 'Soccer', 'Tennis', 'Word Origins', 'Rhyme Time', 'Before & After', 'Four-Letter Words',
  'Colors', 'Things With Wheels', 'Bridges', 'Trains', 'Holidays', 'Hats', 'Superheroes',
];

/** Name each blank category for the host, steering clear of the ones they have used. A square for their own facts is theirs to name. */
export function fillBlanks(draft: AiDraft, used: string[] = [], random: () => number = Math.random): AiDraft {
  const rows = activeRows(draft);
  const key = (name: string) => name.trim().toLowerCase();
  const here = new Set(rows.map((row) => key(row.name)));
  const before = new Set(used.map(key));
  const free = IDEAS.filter((idea) => !here.has(key(idea)));
  const fresh = free.filter((idea) => !before.has(key(idea)));
  const blank = rows.filter((row) => !row.name.trim() && !row.personal && !hasClues(row));
  const pool = fresh.length >= blank.length ? fresh : free;
  return blank.reduce((next, row) => patchRow(next, row.id, { name: pool.splice(Math.floor(random() * pool.length), 1)[0] }), draft);
}
