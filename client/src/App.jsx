import { useState } from 'react';
import './App.css';

const CATEGORIES = ['любое блюдо', 'завтрак', 'обед', 'ужин', 'десерт'];
const DIFFICULTIES = [
  { value: '1', label: 'Только просто' },
  { value: '2', label: 'До средней сложности' },
  { value: '3', label: 'Любая сложность' },
];
const LEVEL_NAMES = { 1: 'просто', 2: 'средне', 3: 'сложно' };

function RecipeCard({ recipe }) {
  const missing = recipe.missing || [];
  return (
    <article className="card">
      <h3>{recipe.title}</h3>
      <p className="meta">
        {recipe.category} · {LEVEL_NAMES[recipe.difficulty] || '—'} · {recipe.time_min} мин
      </p>
      <p>
        <b>Есть:</b> {(recipe.have || []).join(', ') || '—'}
      </p>
      <p className={missing.length === 0 ? 'ok' : 'warn'}>
        <b>Не хватает:</b> {missing.length === 0 ? 'всё есть!' : missing.join(', ')}
      </p>
      <details>
        <summary>Как готовить</summary>
        <ol>
          {(recipe.steps || []).map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      </details>
    </article>
  );
}

export default function App() {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [difficulty, setDifficulty] = useState('3');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  function handleFile(e) {
    const f = e.target.files[0];
    if (!f) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
    setResult(null);
    setError('');
  }

  async function handleSubmit() {
    if (!file) return;
    setLoading(true);
    setError('');
    setResult(null);

    const formData = new FormData();
    formData.append('photo', file);
    formData.append('category', category);
    formData.append('difficulty', difficulty);

    try {
      const response = await fetch('/api/analyze', { method: 'POST', body: formData });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Что-то пошло не так');
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // Рецепты, где не хватает меньше всего продуктов, — сверху
  const sortedRecipes = result
    ? [...(result.recipes || [])].sort(
        (a, b) => (a.missing || []).length - (b.missing || []).length
      )
    : [];

  return (
    <main className="app">
      <h1>Что приготовить из того, что есть</h1>
      <p className="lead">Загрузи фото холодильника или продуктов — получишь рецепты.</p>

      <section className="controls">
        <input type="file" accept="image/*" onChange={handleFile} />

        <label>
          Тип блюда
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>

        <label>
          Сложность
          <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
            {DIFFICULTIES.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </label>

        <button onClick={handleSubmit} disabled={!file || loading}>
          {loading ? 'Анализирую фото…' : 'Подобрать рецепты'}
        </button>
      </section>

      {preview && <img className="preview" src={preview} alt="Загруженное фото" />}

      {error && <p className="error">Ошибка: {error}</p>}

      {result && (
        <section>
          <h2>Что видно на фото</h2>
          <p>{(result.products || []).join(', ') || 'ничего не распознано'}</p>

          <h2>Рецепты</h2>
          <div className="grid">
            {sortedRecipes.map((r, i) => (
              <RecipeCard key={i} recipe={r} />
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
