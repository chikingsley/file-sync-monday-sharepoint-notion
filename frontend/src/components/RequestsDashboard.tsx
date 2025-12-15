import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// Types
type RequestStatus = "pending" | "processing" | "completed" | "failed";

type PermitRequest = {
  id: number;
  projectName: string;
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
};

// Status badge styling
const statusConfig: Record<
  RequestStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Pending",
    className:
      "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200",
  },
  processing: {
    label: "Processing",
    className: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
  },
  completed: {
    label: "Completed",
    className:
      "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  },
  failed: {
    label: "Failed",
    className: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
  },
};

function StatusBadge({ status }: { status: RequestStatus }) {
  const config = statusConfig[status];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-medium text-xs ${config.className}`}
    >
      {config.label}
    </span>
  );
}

function TimeAgo({ date }: { date: string }) {
  const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000);

  if (seconds < 60) {
    return <span>{seconds}s ago</span>;
  }
  if (seconds < 3600) {
    return <span>{Math.floor(seconds / 60)}m ago</span>;
  }
  if (seconds < 86_400) {
    return <span>{Math.floor(seconds / 3600)}h ago</span>;
  }
  return <span>{Math.floor(seconds / 86_400)}d ago</span>;
}

function RequestsTable({
  requests,
  onAction,
  onDelete,
}: {
  requests: PermitRequest[];
  onAction?: (id: number, action: string) => void;
  onDelete?: (id: number) => void;
}) {
  if (requests.length === 0) {
    return (
      <div className="py-8 text-center text-muted-foreground">
        No requests found
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-[100px]">ID</TableHead>
          <TableHead>Project</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Created</TableHead>
          <TableHead className="text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {requests.map((request) => (
          <TableRow key={request.id}>
            <TableCell className="font-mono text-muted-foreground">
              #{request.id}
            </TableCell>
            <TableCell className="font-medium">{request.projectName}</TableCell>
            <TableCell>
              <StatusBadge status={request.status} />
            </TableCell>
            <TableCell className="text-muted-foreground">
              <TimeAgo date={request.createdAt} />
            </TableCell>
            <TableCell className="text-right">
              <div className="flex items-center justify-end gap-2">
                {request.status === "pending" && (
                  <Button
                    onClick={() => onAction?.(request.id, "start")}
                    size="sm"
                    variant="outline"
                  >
                    Start
                  </Button>
                )}
                {request.status === "failed" && (
                  <Button
                    onClick={() => onAction?.(request.id, "retry")}
                    size="sm"
                    variant="outline"
                  >
                    Retry
                  </Button>
                )}
                {request.status === "completed" && (
                  <Button
                    onClick={() => onAction?.(request.id, "view")}
                    size="sm"
                    variant="ghost"
                  >
                    View
                  </Button>
                )}
                <Button
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => onDelete?.(request.id)}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function RequestsDashboard() {
  const [requests, setRequests] = useState<PermitRequest[]>([]);
  const [loading, setLoading] = useState(true);

  // Fetch requests from API
  const fetchRequests = useCallback(async () => {
    try {
      const res = await fetch("/api/requests");
      if (res.ok) {
        const data = await res.json();
        setRequests(data);
      }
    } catch (err) {
      console.error("Failed to fetch requests:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Poll for updates every 5 seconds
  useEffect(() => {
    fetchRequests();
    const interval = setInterval(fetchRequests, 5000);
    return () => clearInterval(interval);
  }, [fetchRequests]);

  // Handle actions
  const handleAction = async (id: number, action: string) => {
    try {
      const res = await fetch(`/api/requests/${id}/${action}`, {
        method: "POST",
      });
      if (res.ok) {
        fetchRequests(); // Refresh
      }
    } catch (err) {
      console.error(`Action ${action} failed:`, err);
    }
  };

  // Handle delete
  const handleDelete = async (id: number) => {
    try {
      const res = await fetch(`/api/requests/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        fetchRequests(); // Refresh
      }
    } catch (err) {
      console.error("Delete failed:", err);
    }
  };

  // Clear all requests
  const handleClearAll = async () => {
    if (!window.confirm("Are you sure you want to delete all requests?")) {
      return;
    }
    try {
      const res = await fetch("/api/requests/clear", {
        method: "POST",
      });
      if (res.ok) {
        fetchRequests(); // Refresh
      }
    } catch (err) {
      console.error("Clear all failed:", err);
    }
  };

  // Filter requests by status
  const activeRequests = requests.filter(
    (r) => r.status === "pending" || r.status === "processing"
  );
  const completedRequests = requests.filter((r) => r.status === "completed");
  const failedRequests = requests.filter((r) => r.status === "failed");

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl p-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-2xl">Permit Requests</CardTitle>
          {requests.length > 0 && (
            <Button
              className="text-destructive hover:bg-destructive hover:text-destructive-foreground"
              onClick={handleClearAll}
              size="sm"
              variant="outline"
            >
              <Trash2 className="mr-2 size-4" />
              Clear All
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="active">
            <TabsList>
              <TabsTrigger value="active">
                Active ({activeRequests.length})
              </TabsTrigger>
              <TabsTrigger value="completed">
                Completed ({completedRequests.length})
              </TabsTrigger>
              <TabsTrigger value="failed">
                Failed ({failedRequests.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent className="mt-4" value="active">
              <RequestsTable
                onAction={handleAction}
                onDelete={handleDelete}
                requests={activeRequests}
              />
            </TabsContent>

            <TabsContent className="mt-4" value="completed">
              <RequestsTable
                onAction={handleAction}
                onDelete={handleDelete}
                requests={completedRequests}
              />
            </TabsContent>

            <TabsContent className="mt-4" value="failed">
              <RequestsTable
                onAction={handleAction}
                onDelete={handleDelete}
                requests={failedRequests}
              />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
