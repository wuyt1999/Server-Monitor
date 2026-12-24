import { useReorder } from "./useReorder";
import {
  LayoutDashboard,
  Layers3,
  UsersRound,
  ChartNoAxesCombined,
  Network,
  History,
  GripVertical,
} from "lucide-react";
import { type NavKey } from "./model";
import { setNavOrder, useMonitor } from "./store";

const entries = {
  fleet: ["GPU 总览", Network],
  home: ["监控总览", LayoutDashboard],
  gpu: ["GPU 设备", Layers3],
  users: ["用户排行", UsersRound],
  history: ["历史趋势", ChartNoAxesCombined],
  alerts: ["通知历史", History],
} as const;

export function Navigation({
  page,
  navigate,
}: {
  page: NavKey;
  navigate: (key: NavKey) => void;
}) {
  const order = useMonitor((s) => s.navOrder);
  const sort = useReorder(order, setNavOrder);
  return (
    <nav aria-label="主导航" className={sort.dragging ? "reordering" : ""}>
      {order.map((key, index) => {
        const [name, Icon] = entries[key];
        return (
          <button
            key={key}
            className="navitem"
            aria-current={page === key ? "page" : undefined}
            title="拖动排序，或按 Alt + ↑ / ↓ 调整位置"
            {...sort.row(index)}
            {...sort.handle(index, () => navigate(key))}
          >
            <Icon size={18} />
            {name}
            <GripVertical className="nav-grip" size={15} aria-hidden />
          </button>
        );
      })}
    </nav>
  );
}
