export function bindViewerBackground(element, scene, Color, render = () => {}) {
  const theme = window.matchMedia("(prefers-color-scheme: dark)");
  const update = () => {
    scene.background = new Color(
      getComputedStyle(element).getPropertyValue("--viewer-bg").trim() ||
        "#efefed",
    );
    render();
  };
  theme.addEventListener("change", update);
  update();
  return () => theme.removeEventListener("change", update);
}
