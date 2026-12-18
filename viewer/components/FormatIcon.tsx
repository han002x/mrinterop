/** Official glTF (Khronos) and IFC (buildingSMART) logos, served from /brand. Trademarks of their owners. */
export default function FormatIcon({ format }: { format: "glb" | "ifc" }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={`format-icon format-icon-${format}`} src={format === "glb" ? "/brand/gltf.svg" : "/brand/ifc.png"} alt="" height={16} draggable={false} />;
}
