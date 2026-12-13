import AppRoutes from "./routes";

function App() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <h1 className="text-2xl font-semibold p-8">ShopWave</h1>
      <AppRoutes />
    </div>
  );
}

export default App;
