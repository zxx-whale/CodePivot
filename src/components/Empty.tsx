import { Folder, type LucideIcon } from "lucide-react";
export default function Empty({
  title,
  text,
  icon: Icon = Folder,
}: {
  title: string;
  text: string;
  icon?: LucideIcon;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon size={26} />
      </span>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}
