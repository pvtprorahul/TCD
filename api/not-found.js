export default function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(404).json({
    ok: false,
    error: 'API route not found.',
    path: req.url || '',
  });
}
