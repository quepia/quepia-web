"use client"

import { useState, useEffect, useRef, useCallback, useMemo } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { AppSidebar } from "@/components/sistema/quepia/app-sidebar"
import { TopHeader } from "@/components/sistema/quepia/top-header"
import { useAuth, useProjects, useAllTasks, useAllCalendarEvents, useSistemaUsers, useProjectTemplates, useClientBrief, useNotifications } from "@/lib/sistema/hooks"
import type { Task, ProjectWithChildren, SistemaUser } from "@/types/sistema"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { SistemaNotification } from "@/lib/sistema/hooks/useNotifications"
import { Loader2 } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { Button, Loading } from "@/components/sistema/ui"
import { getLocalDateKey, getTaskDeadlineDateKey, shiftDateKey, toTaskDeadlineTimestamp, formatRelativeDateKey } from "@/lib/sistema/task-deadlines"
import { notifyTaskAssignment } from "@/lib/sistema/actions/notifications"
import { resolveDashboardRoute, VIEW_LABELS } from "@/lib/sistema/navigation"
import { flattenWorkProjects } from "@/lib/sistema/project-tree"
import { useToast } from "@/components/ui/toast-provider"
import type { ProjectFormValues } from "@/components/sistema/quepia/project-form-modal"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { useEscapeLayer } from "@/lib/sistema/hooks/useEscapeLayer"
import type { ProjectWorkspaceSection } from "@/components/sistema/quepia/project-workspace-header"

const TASK_VIEWS = new Set([
    "dashboard",
    "today",
    "upcoming",
    "completed",
    "search",
    "inbox",
    "workload",
    "calendar",
    "portfolio",
])

const EVENT_VIEWS = new Set(["dashboard", "calendar"])

const SIDEBAR_COLLAPSED_KEY = "quepia:sistema:sidebar-collapsed"

const DOCS_SECTION_BY_VIEW: Record<string, string> = {
    dashboard: "tabs-principales",
    search: "tabs-principales",
    inbox: "tabs-principales",
    today: "tabs-principales",
    upcoming: "tabs-principales",
    calendar: "tabs-principales",
    workload: "tabs-principales",
    completed: "tabs-principales",
    portfolio: "tabs-principales",
    crm: "tabs-admin",
    proposals: "tabs-admin",
    accounting: "tabs-admin",
    efemerides: "tabs-admin",
    social: "tabs-admin",
    publications: "tabs-admin",
    "monthly-backups": "tabs-admin",
    "admin-users": "tabs-admin",
    "admin-projects": "tabs-admin",
    "admin-services": "tabs-admin",
    "admin-config": "tabs-admin",
    "admin-team": "tabs-admin",
    docs: "inicio",
}

/** Pantallas previas al sistema: carga, sesión y configuración. */
const FullScreen = ({ children }: { children: React.ReactNode }) => (
    <main className="flex min-h-[100svh] items-center justify-center bg-[#0a0a0a] px-6">
        <div className="w-full max-w-sm">{children}</div>
    </main>
)

const ViewFallback = () => (
    <div className="flex flex-1 items-center justify-center p-6 text-sys-dim">
        <Loader2 className="h-5 w-5 animate-spin" />
    </div>
)

const ModalFallback = () => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
        <Loader2 className="h-6 w-6 animate-spin text-sys-soft" />
    </div>
)

const KanbanBoard = dynamic(
    () => import("@/components/sistema/quepia/kanban-board").then((mod) => mod.KanbanBoard),
    { loading: ViewFallback }
)
const ProjectIntelligenceView = dynamic(
    () => import("@/components/sistema/quepia/project-intelligence-view").then((mod) => mod.ProjectIntelligenceView),
    { loading: ViewFallback }
)
const TaskDetailModal = dynamic(
    () => import("@/components/sistema/quepia/task-detail-modal").then((mod) => mod.TaskDetailModal),
    { loading: ModalFallback }
)
const DashboardOverview = dynamic(
    () => import("@/components/sistema/quepia/dashboard-overview").then((mod) => mod.DashboardOverview),
    { loading: ViewFallback }
)
const NotificationSettings = dynamic(
    () => import("@/components/sistema/quepia/notification-settings").then((mod) => mod.NotificationSettings),
    { loading: ModalFallback }
)
const TodayView = dynamic(
    () => import("@/components/sistema/quepia/today-view").then((mod) => mod.TodayView),
    { loading: ViewFallback }
)
const UpcomingView = dynamic(
    () => import("@/components/sistema/quepia/upcoming-view").then((mod) => mod.UpcomingView),
    { loading: ViewFallback }
)
const CompletedView = dynamic(
    () => import("@/components/sistema/quepia/completed-view").then((mod) => mod.CompletedView),
    { loading: ViewFallback }
)
const SearchView = dynamic(
    () => import("@/components/sistema/quepia/search-view").then((mod) => mod.SearchView),
    { loading: ViewFallback }
)
const CalendarView = dynamic(
    () => import("@/components/sistema/quepia/calendar-view").then((mod) => mod.CalendarView),
    { loading: ViewFallback }
)
const InboxView = dynamic(
    () => import("@/components/sistema/quepia/inbox-view").then((mod) => mod.InboxView),
    { loading: ViewFallback }
)
const WorkloadView = dynamic(
    () => import("@/components/sistema/quepia/workload-view").then((mod) => mod.WorkloadView),
    { loading: ViewFallback }
)
const DocsView = dynamic(
    () => import("@/components/sistema/quepia/docs-view").then((mod) => mod.DocsView),
    { loading: ViewFallback }
)
const PortfolioView = dynamic(
    () => import("@/components/sistema/quepia/portfolio-view").then((mod) => mod.PortfolioView),
    { loading: ViewFallback }
)
const ClientProfile = dynamic(
    () => import("@/components/sistema/quepia/client-profile").then((mod) => mod.ClientProfile),
    { loading: ModalFallback }
)
const BriefingForm = dynamic(
    () => import("@/components/sistema/quepia/briefing-form").then((mod) => mod.BriefingForm),
    { loading: ModalFallback }
)
const ProposalsView = dynamic(
    () => import("@/components/sistema/quepia/proposals-view").then((mod) => mod.ProposalsView),
    { loading: ViewFallback }
)
const AdminUsersView = dynamic(
    () => import("@/components/sistema/quepia/admin-users-view").then((mod) => mod.AdminUsersView),
    { loading: ViewFallback }
)
const AdminProjectsView = dynamic(
    () => import("@/components/sistema/quepia/admin-projects-view").then((mod) => mod.AdminProjectsView),
    { loading: ViewFallback }
)
const AdminServicesView = dynamic(
    () => import("@/components/sistema/quepia/admin-services-view").then((mod) => mod.AdminServicesView),
    { loading: ViewFallback }
)
const AdminConfigView = dynamic(
    () => import("@/components/sistema/quepia/admin-config-view").then((mod) => mod.AdminConfigView),
    { loading: ViewFallback }
)
const AdminTeamView = dynamic(
    () => import("@/components/sistema/quepia/admin-team-view").then((mod) => mod.AdminTeamView),
    { loading: ViewFallback }
)
const AccountingView = dynamic(
    () => import("@/components/sistema/quepia/accounting-view").then((mod) => mod.AccountingView),
    { loading: ViewFallback }
)
const CrmPipelineView = dynamic(
    () => import("@/components/sistema/quepia/crm-pipeline-view").then((mod) => mod.CrmPipelineView),
    { loading: ViewFallback }
)
const MonthlyBackupsView = dynamic(
    () => import("@/components/sistema/quepia/monthly-backups-view").then(mod => mod.MonthlyBackupsView),
    { loading: () => <ViewFallback /> },
)

const PublicationsModule = dynamic(
    () => import("@/components/sistema/social/publications-module").then((mod) => mod.PublicationsModule),
    { loading: () => <div className="p-6 text-sys-dim">Cargando publicaciones…</div> },
)

const SocialModule = dynamic(
    () => import("@/components/sistema/social/social-module").then((mod) => mod.SocialModule),
    { loading: ViewFallback, ssr: false }
)
const EfemeridesView = dynamic(
    () => import("@/components/sistema/quepia/efemerides-view").then((mod) => mod.EfemeridesView),
    { loading: ViewFallback }
)
const ProjectMembersModal = dynamic(
    () => import("@/components/sistema/quepia/project-members-modal").then((mod) => mod.ProjectMembersModal),
    { loading: ModalFallback }
)
const NotificationsPanel = dynamic(
    () => import("@/components/sistema/quepia/notifications-panel").then((mod) => mod.NotificationsPanel),
    { loading: ModalFallback }
)
const ProjectFormModal = dynamic(
    () => import("@/components/sistema/quepia/project-form-modal").then((mod) => mod.ProjectFormModal),
    { loading: ModalFallback }
)

type ProjectVisitStore = {
    counts: Record<string, number>
    lastVisited?: string
}

function readProjectVisits(key: string): ProjectVisitStore {
    if (typeof window === "undefined") return { counts: {} }
    try {
        const raw = window.localStorage.getItem(key)
        if (!raw) return { counts: {} }
        const parsed = JSON.parse(raw) as ProjectVisitStore
        if (!parsed || typeof parsed !== "object") return { counts: {} }
        return {
            counts: parsed.counts || {},
            lastVisited: parsed.lastVisited,
        }
    } catch (error) {
        console.error("Failed to read project visits:", error)
        return { counts: {} }
    }
}

function writeProjectVisits(key: string, data: ProjectVisitStore) {
    if (typeof window === "undefined") return
    try {
        window.localStorage.setItem(key, JSON.stringify(data))
    } catch (error) {
        console.error("Failed to write project visits:", error)
    }
}

function getMostVisitedProjectId(counts: Record<string, number>) {
    let bestId: string | null = null
    let bestCount = -1
    Object.entries(counts).forEach(([id, count]) => {
        if (count > bestCount) {
            bestCount = count
            bestId = id
        }
    })
    return bestId
}

export default function DashboardPage({
    showMcpSetup = false,
}: {
    showMcpSetup?: boolean
}) {
    const router = useRouter()
    const searchParams = useSearchParams()
    const { toast } = useToast()
    const { user, sistemaUser, loading: authLoading, isAuthenticated, tablesExist, signOut, authError, retryAuth } = useAuth()

    const isAdmin = sistemaUser?.role === "admin"
    const {
        view: activeView,
        projectId: activeProjectId,
        section: projectWorkspaceSection,
        taskId: selectedTaskId,
        denied: isViewDenied,
    } = useMemo(() => resolveDashboardRoute(new URLSearchParams(searchParams.toString()), isAdmin), [isAdmin, searchParams])
    // Mediodía del día de Córdoba, para que el mes sea el correcto en cualquier zona.
    const [calendarDate, setCalendarDate] = useState(() => new Date(`${getLocalDateKey()}T12:00:00`))
    const [mostVisitedProjectId, setMostVisitedProjectId] = useState<string | null>(null)
    const kanbanRefreshRef = useRef<(() => void) | null>(null)

    const [theme, setTheme] = useState<"light" | "dark">("dark")

    // Settings modal state
    const [showSettingsModal, setShowSettingsModal] = useState(false)
    const [showNotificationsPanel, setShowNotificationsPanel] = useState(false)

    // Client profile & briefing state
    const [showClientProfile, setShowClientProfile] = useState(false)
    const [showBriefingForm, setShowBriefingForm] = useState(false)

    // Project members modal state
    const [membersProjectId, setMembersProjectId] = useState<string | null>(null)

    // New project modal state
    const [showNewProjectModal, setShowNewProjectModal] = useState(false)
    const [editingProjectId, setEditingProjectId] = useState<string | null>(null)
    const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false)
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)
    const sidebarPrefHydrated = useRef(false)

    const isTaskView = TASK_VIEWS.has(activeView)
    const shouldLoadAllEvents = EVENT_VIEWS.has(activeView)
    const shouldLoadSistemaUsers = activeView === "workload" || activeView === "today" || (activeView === "admin-users" && isAdmin)
    const shouldLoadTemplates = showNewProjectModal
    const briefingProjectId = showBriefingForm ? activeProjectId : null
    const eventWindow = useMemo(() => {
        // El margen alcanza a los eventos con hora: las 21 de Córdoba del último
        // día ya son el día siguiente en UTC. La vista descarta lo que sobra.
        const toWindow = (from: string, to: string) => ({
            from: `${from}T00:00:00.000Z`,
            to: `${shiftDateKey(to, 1)}T03:00:00.000Z`,
        })

        if (activeView === "calendar") {
            const month = `${calendarDate.getFullYear()}-${String(calendarDate.getMonth() + 1).padStart(2, "0")}`
            const lastDay = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 0).getDate()
            return toWindow(`${month}-01`, `${month}-${lastDay}`)
        }
        if (activeView !== "dashboard") return null

        const today = getLocalDateKey()
        return toWindow(today, shiftDateKey(today, 7))
    }, [activeView, calendarDate])

    const { projects, setProjectArchived, createProject, updateProject, refresh: refreshProjects, loading: projectsLoading } = useProjects(user?.id)
    const { tasks: allTasks, loading: allTasksLoading, error: allTasksError, refresh: refreshAllTasks, updateTask } = useAllTasks(user?.id)
    const calendarMonth = `${calendarDate.getFullYear()}-${String(calendarDate.getMonth() + 1).padStart(2, "0")}`
    const calendarTaskIds = useMemo(() => allTasks
        .filter((task) => !task.completed && getTaskDeadlineDateKey(task)?.startsWith(calendarMonth))
        .slice()
        .sort((first, second) => {
            const byDate = (getTaskDeadlineDateKey(first) || "").localeCompare(getTaskDeadlineDateKey(second) || "")
            if (byDate !== 0) return byDate
            return first.created_at.localeCompare(second.created_at)
        })
        .map((task) => task.id), [allTasks, calendarMonth])
    const { events: allEvents, loading: allEventsLoading, error: allEventsError, refresh: refreshAllEvents } = useAllCalendarEvents(user?.id, {
        enabled: shouldLoadAllEvents,
        from: eventWindow?.from,
        to: eventWindow?.to,
    })
    const { users: sistemaUsers, loading: sistemaUsersLoading, refresh: refreshUsers } = useSistemaUsers({ enabled: shouldLoadSistemaUsers })
    const { templates, createProjectFromTemplate } = useProjectTemplates({ enabled: shouldLoadTemplates })
    const { brief, loading: briefLoading, error: briefError, saveBrief } = useClientBrief(briefingProjectId)
    const {
        notifications,
        loading: notificationsLoading,
        error: notificationsError,
        refresh: refreshNotifications,
        unreadCount: unreadNotificationsCount,
        markAsRead,
        markAllAsRead,
    } = useNotifications(user?.id)

    const projectById = useMemo(() => {
        const map = new Map<string, ProjectWithChildren>()
        const walk = (list: ProjectWithChildren[]) => {
            list.forEach((project) => {
                map.set(project.id, project)
                if (project.children && project.children.length > 0) {
                    walk(project.children)
                }
            })
        }
        walk(projects)
        return map
    }, [projects])

    const activeProject = activeProjectId ? projectById.get(activeProjectId) ?? null : null
    const membersProject = membersProjectId ? projectById.get(membersProjectId) ?? null : null
    const hashProjects = useMemo(() => flattenWorkProjects(projects), [projects])
    const teamUsers = useMemo(
        () => sistemaUsers.filter((person) => person.is_authorized !== false && person.is_active !== false && !person.deleted_at),
        [sistemaUsers]
    )
    const isProjectView = activeView === "project"
    const breadcrumb = useMemo(() => {
        if (activeView === "project") {
            const projectName = activeProject?.nombre || "Proyecto"
            if (projectWorkspaceSection === "production") return [projectName]
            return [projectName, projectWorkspaceSection === "stories" ? "Historias" : "Inteligencia"]
        }
        return [VIEW_LABELS[activeView]]
    }, [activeProject, activeView, projectWorkspaceSection])

    const projectVisitsKey = user?.id ? `quepia:projectVisits:${user.id}` : null

    useEffect(() => {
        if (!projectVisitsKey) {
            setMostVisitedProjectId(null)
            return
        }
        const stored = readProjectVisits(projectVisitsKey)
        setMostVisitedProjectId(getMostVisitedProjectId(stored.counts))
    }, [projectVisitsKey])

    useEffect(() => {
        if (typeof window === "undefined") return
        setIsSidebarCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1")
        sidebarPrefHydrated.current = true
    }, [])

    useEffect(() => {
        if (typeof window === "undefined") return
        // Sin esta guarda el primer render pisaría la preferencia guardada.
        if (!sidebarPrefHydrated.current) return
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, isSidebarCollapsed ? "1" : "0")
    }, [isSidebarCollapsed])

    useEffect(() => {
        if (typeof window === "undefined") return
        const stored = window.localStorage.getItem("quepia:sistema:theme")
        if (stored === "light" || stored === "dark") {
            setTheme(stored)
            return
        }
        const prefersLight = window.matchMedia?.("(prefers-color-scheme: light)")?.matches
        setTheme(prefersLight ? "light" : "dark")
    }, [])

    useEffect(() => {
        if (typeof window === "undefined") return
        document.body.dataset.sistemaTheme = theme
        window.localStorage.setItem("quepia:sistema:theme", theme)
        return () => {
            delete document.body.dataset.sistemaTheme
        }
    }, [theme])

    useEffect(() => {
        if (!projectVisitsKey || !activeProjectId) return
        const stored = readProjectVisits(projectVisitsKey)
        stored.counts[activeProjectId] = (stored.counts[activeProjectId] || 0) + 1
        stored.lastVisited = activeProjectId
        writeProjectVisits(projectVisitsKey, stored)
        setMostVisitedProjectId(getMostVisitedProjectId(stored.counts))
    }, [activeProjectId, projectVisitsKey])

    const updateDashboardUrl = useCallback((mutate: (params: URLSearchParams) => void) => {
        const url = new URL(window.location.href)
        mutate(url.searchParams)
        if (url.href === window.location.href) return
        window.history.pushState({}, "", url)
    }, [])

    useEffect(() => {
        if (!sistemaUser || !isViewDenied) return
        const url = new URL(window.location.href)
        url.searchParams.set("view", "dashboard")
        window.history.replaceState({}, "", url)
        toast({ title: "Esa sección es solo para administradores", variant: "warning" })
    }, [isViewDenied, sistemaUser, toast])

    const openTask = useCallback((taskId: string) => {
        updateDashboardUrl((params) => params.set("taskId", taskId))
    }, [updateDashboardUrl])

    // Lo que se cambió en un tablero tiene que verse al volver a las listas.
    const isFirstTaskView = useRef(true)
    useEffect(() => {
        if (isFirstTaskView.current) {
            isFirstTaskView.current = false
            return
        }
        if (isTaskView) void refreshAllTasks()
    }, [activeView, isTaskView, refreshAllTasks])

    const saveTaskCompleted = useCallback(async function save(task: TaskWithProject, completed: boolean, canUndo = true) {
        const failure = await updateTask(task.id, { completed })
        if (failure) {
            toast({
                title: completed ? "No se pudo completar la tarea" : "No se pudo reabrir la tarea",
                description: `«${task.titulo}» quedó como estaba. ${failure}`,
                variant: "error",
                action: { label: "Reintentar", onClick: () => void save(task, completed, canUndo) },
            })
            return
        }
        if (canUndo) {
            toast({
                title: completed ? "Tarea completada" : "Tarea reabierta",
                description: task.titulo,
                variant: "success",
                action: { label: "Deshacer", onClick: () => void save(task, !completed, false) },
            })
        }
    }, [toast, updateTask])

    const handleToggleComplete = useCallback((task: TaskWithProject) => {
        void saveTaskCompleted(task, !task.completed)
    }, [saveTaskCompleted])

    const handleScheduleTask = useCallback(async function schedule(task: TaskWithProject, dateKey: string) {
        const failure = await updateTask(task.id, { deadline: toTaskDeadlineTimestamp(dateKey), due_date: dateKey })
        if (failure) {
            toast({
                title: "No se pudo agendar la tarea",
                description: `«${task.titulo}» sigue sin fecha. ${failure}`,
                variant: "error",
                action: { label: "Reintentar", onClick: () => void schedule(task, dateKey) },
            })
            return
        }
        toast({ title: `Agendada: ${formatRelativeDateKey(dateKey)}`, description: task.titulo, variant: "success" })
    }, [toast, updateTask])

    const handleAssignTask = useCallback(async function assign(task: TaskWithProject, person: SistemaUser) {
        const failure = await updateTask(
            task.id,
            { assignee_id: person.id },
            { assignee: { id: person.id, nombre: person.nombre, avatar_url: person.avatar_url } }
        )
        if (failure) {
            toast({
                title: "No se pudo asignar la tarea",
                description: `«${task.titulo}» quedó como estaba. ${failure}`,
                variant: "error",
                action: { label: "Reintentar", onClick: () => void assign(task, person) },
            })
            return
        }
        toast({ title: `Asignada a ${person.nombre}`, description: task.titulo, variant: "success" })
        if (user?.id && user.id !== person.id) {
            void notifyTaskAssignment({
                userId: person.id,
                actorId: user.id,
                taskId: task.id,
                taskTitle: task.titulo,
                projectId: task.project_id,
                projectName: task.project?.nombre,
                source: "app",
            })
        }
    }, [toast, updateTask, user?.id])

    const handleTaskClick = useCallback((task: Task | TaskWithProject) => openTask(task.id), [openTask])

    const handleViewChange = useCallback((view: string) => {
        updateDashboardUrl((params) => {
            params.set("view", view)
            params.delete("project")
            params.delete("projectId")
            params.delete("assetId")
            params.delete("section")
            params.delete("taskId")
            if (view !== "docs") {
                params.delete("docs")
            }
        })
    }, [updateDashboardUrl])

    const handleArchiveProject = async (projectId: string, archived: boolean) => {
        const error = await setProjectArchived(projectId, archived)
        if (error) return error
        void refreshAllTasks()
        void refreshAllEvents()
        if (archived && activeProjectId === projectId) {
            handleViewChange("dashboard")
        }
        return null
    }

    const handleEditProject = (projectId: string) => {
        if (!projectById.has(projectId)) return
        setEditingProjectId(projectId)
        setShowNewProjectModal(true)
    }

    const closeNewProjectModal = useCallback(() => {
        setShowNewProjectModal(false)
        setEditingProjectId(null)
    }, [])

    const openNewProjectModal = useCallback(() => {
        setEditingProjectId(null)
        setShowNewProjectModal(true)
    }, [])

    const handleProjectOpen = useCallback((projectId: string) => {
        updateDashboardUrl((params) => {
            params.set("project", projectId)
            params.delete("projectId")
            params.delete("assetId")
            params.delete("taskId")
            params.delete("view")
            params.delete("docs")
            params.delete("section")
        })
    }, [updateDashboardUrl])

    const handleProjectWorkspaceSectionChange = useCallback((section: ProjectWorkspaceSection) => {
        if (!activeProjectId) return
        updateDashboardUrl((params) => {
            params.set("project", activeProjectId)
            params.delete("view")
            params.delete("docs")
            if (section === "production") params.delete("section")
            else params.set("section", section)
        })
    }, [activeProjectId, updateDashboardUrl])

    const closeMobileSidebar = useCallback(() => {
        setIsMobileSidebarOpen(false)
    }, [])

    useEscapeLayer(isMobileSidebarOpen, closeMobileSidebar)
    const closeSettings = useCallback(() => setShowSettingsModal(false), [])
    const settingsDialogRef = useDialog<HTMLDivElement>(showSettingsModal, closeSettings)

    const openMobileSidebar = useCallback(() => {
        setIsMobileSidebarOpen(true)
    }, [])

    // El perfil de sistema puede no tener foto cargada: en ese caso usamos la
    // del proveedor de login para que el avatar no quede siempre en iniciales.
    const sidebarAvatarUrl = useMemo(() => {
        const metadata = user?.user_metadata as Record<string, unknown> | undefined
        const fromProvider = [metadata?.avatar_url, metadata?.picture].find(
            (value): value is string => typeof value === "string" && value.length > 0
        )
        return sistemaUser?.avatar_url || fromProvider || null
    }, [sistemaUser?.avatar_url, user?.user_metadata])

    const toggleSidebarCollapsed = useCallback(() => {
        setIsSidebarCollapsed((prev) => !prev)
    }, [])

    const handleSidebarViewChange = useCallback((view: string) => {
        handleViewChange(view)
        closeMobileSidebar()
    }, [closeMobileSidebar, handleViewChange])

    const handleSidebarProjectChange = useCallback((projectId: string) => {
        handleProjectOpen(projectId)
        closeMobileSidebar()
    }, [closeMobileSidebar, handleProjectOpen])

    const handleOpenSettings = useCallback(() => {
        setShowSettingsModal(true)
        setShowNotificationsPanel(false)
        closeMobileSidebar()
    }, [closeMobileSidebar])

    const openNotificationsPanel = useCallback(() => {
        setShowNotificationsPanel(true)
        void refreshNotifications()
        closeMobileSidebar()
    }, [closeMobileSidebar, refreshNotifications])

    const closeNotificationsPanel = useCallback(() => {
        setShowNotificationsPanel(false)
    }, [])

    const openSearchView = useCallback(() => {
        handleViewChange("search")
    }, [handleViewChange])

    const openShareDialog = useCallback(() => {
        if (!activeProjectId) return
        setMembersProjectId(activeProjectId)
    }, [activeProjectId])

    const handleAddProjectFromSidebar = useCallback(() => {
        openNewProjectModal()
        closeMobileSidebar()
    }, [closeMobileSidebar, openNewProjectModal])

    const toggleTheme = useCallback(() => {
        setTheme((prev) => (prev === "light" ? "dark" : "light"))
    }, [])

    const openClientProfile = useCallback(() => {
        setShowClientProfile(true)
    }, [])

    const openBriefingForm = useCallback(() => {
        setShowBriefingForm(true)
    }, [])

    const handleOpenDocsForCurrentContext = useCallback(() => {
        const targetSection = isProjectView ? "proyectos" : (DOCS_SECTION_BY_VIEW[activeView] || "inicio")
        updateDashboardUrl((params) => {
            params.set("view", "docs")
            params.set("docs", targetSection)
            params.delete("taskId")
            params.delete("projectId")
            params.delete("assetId")
            params.delete("project")
            params.delete("section")
        })
    }, [activeView, isProjectView, updateDashboardUrl])

    const handleNotificationClick = useCallback((notification: SistemaNotification) => {
        setShowNotificationsPanel(false)
        if (!notification.link) return

        const target = new URL(notification.link, window.location.origin)
        if (target.origin !== window.location.origin || target.pathname !== "/sistema") {
            window.location.href = target.href
            return
        }

        // Una tarea se abre encima de lo que estabas mirando, sin sacarte de ahí.
        const taskId = target.searchParams.get("taskId")
        if (taskId) {
            openTask(taskId)
            return
        }
        router.push(`${target.pathname}${target.search}`)
    }, [openTask, router])

    const handleSaveProject = async ({ templateId, ...values }: ProjectFormValues): Promise<boolean> => {
        if (!user?.id) return false
        if (editingProjectId) return updateProject(editingProjectId, values)
        if (!templateId) return Boolean(await createProject({ ...values, owner_id: user.id }))

        const projectId = await createProjectFromTemplate(templateId, values.nombre, user.id, values.color, values.parent_id, {
            icon: values.icon,
            logo_url: values.logo_url,
        })
        if (projectId) await refreshProjects(true)
        return Boolean(projectId)
    }

    const handleCloseModal = useCallback(() => {
        updateDashboardUrl((params) => params.delete("taskId"))
    }, [updateDashboardUrl])

    const handleModalUpdate = useCallback(() => {
        // Silently refresh the kanban board data (no remounting)
        kanbanRefreshRef.current?.()
        // Refresh global task list for sidebar views
        refreshAllTasks()
        if (activeView === "calendar") {
            refreshAllEvents()
        }
    }, [activeView, refreshAllTasks, refreshAllEvents])

    const content = useMemo(() => {
        if (isProjectView) {
            if (projectWorkspaceSection === "intelligence" && activeProjectId) {
                return (
                    <ProjectIntelligenceView
                        key={`${activeProjectId}-intelligence`}
                        projectId={activeProjectId}
                        projectName={activeProject?.nombre || "Proyecto"}
                        activeWorkspaceSection={projectWorkspaceSection}
                        onWorkspaceSectionChange={handleProjectWorkspaceSectionChange}
                        onTaskCreated={refreshAllTasks}
                    />
                )
            }
            return (
                <KanbanBoard
                    key={activeProjectId || "project"}
                    projectId={activeProjectId || undefined}
                    projectName={activeProject?.nombre || "Selecciona un proyecto"}
                    onTaskClick={handleTaskClick}
                    onRefreshRef={kanbanRefreshRef}
                    userId={user?.id}
                    activeWorkspaceSection={projectWorkspaceSection}
                    onWorkspaceSectionChange={handleProjectWorkspaceSectionChange}
                />
            )
        }

        switch (activeView) {
            case "today":
                return (
                    <TodayView
                        tasks={allTasks}
                        users={teamUsers}
                        userId={user?.id}
                        onTaskClick={handleTaskClick}
                        onToggleComplete={handleToggleComplete}
                        onSchedule={handleScheduleTask}
                        onAssign={handleAssignTask}
                    />
                )
            case "upcoming":
                return <UpcomingView tasks={allTasks} onTaskClick={handleTaskClick} onToggleComplete={handleToggleComplete} />
            case "completed":
                return <CompletedView tasks={allTasks} onTaskClick={handleTaskClick} onToggleComplete={handleToggleComplete} />
            case "search":
                return (
                    <SearchView
                        tasks={allTasks}
                        projects={hashProjects}
                        onTaskClick={handleTaskClick}
                        onToggleComplete={handleToggleComplete}
                        onProjectOpen={handleProjectOpen}
                    />
                )
            case "inbox":
                return <InboxView tasks={allTasks} onTaskClick={handleTaskClick} />
            case "workload":
                return (
                    <WorkloadView
                        tasks={allTasks}
                        users={teamUsers}
                        loading={sistemaUsersLoading && teamUsers.length === 0}
                        onTaskClick={handleTaskClick}
                    />
                )
            case "admin-users":
                if (!isAdmin) return null
                return (
                    <AdminUsersView
                        users={sistemaUsers}
                        currentUserId={user?.id}
                        onRefresh={refreshUsers}
                    />
                )
            case "admin-projects":
                if (!isAdmin) return null
                return <AdminProjectsView />
            case "admin-services":
                if (!isAdmin) return null
                return <AdminServicesView />
            case "admin-config":
                if (!isAdmin) return null
                return <AdminConfigView />
            case "admin-team":
                if (!isAdmin) return null
                return <AdminTeamView />
            case "calendar":
                return (
                    <CalendarView
                        tasks={allTasks}
                        events={allEvents}
                        loading={allEventsLoading}
                        error={allEventsError}
                        tasksLoading={allTasksLoading}
                        currentDate={calendarDate}
                        onCurrentDateChange={setCalendarDate}
                        onTaskClick={handleTaskClick}
                        userId={user?.id}
                        userName={sistemaUser?.nombre}
                        projects={hashProjects}
                        onRefresh={() => {
                            void refreshAllEvents()
                            void refreshAllTasks()
                        }}
                    />
                )
            case "portfolio":
                return (
                    <PortfolioView
                        projects={projects}
                        tasks={allTasks}
                        loading={projectsLoading && projects.length === 0}
                        onProjectClick={handleProjectOpen}
                    />
                )
            case "proposals":
                if (!isAdmin) return null
                return <ProposalsView projects={projects} userId={user?.id} />
            case "crm":
                if (!isAdmin) return null
                return <CrmPipelineView userId={user?.id} />
            case "efemerides":
                if (!isAdmin) return null
                return <EfemeridesView projects={projects} userId={user?.id} isAdmin={isAdmin} />
            case "accounting":
                if (!isAdmin) return null
                return <AccountingView projects={projects} />
            case "monthly-backups":
                if (!isAdmin) return null
                return <MonthlyBackupsView />
            case "publications":
                if (!isAdmin) return null
                return <PublicationsModule />
            case "social":
                // La API revalida admin global (autorizado y activo) en cada solicitud.
                if (!isAdmin) return null
                return <SocialModule />
            case "docs":
                return <DocsView isAdmin={isAdmin} />
            default:
                return (
                    <DashboardOverview
                        tasks={allTasks}
                        events={allEvents}
                        eventsLoading={allEventsLoading}
                        onTaskClick={handleTaskClick}
                        onViewChange={handleViewChange}
                        onProjectOpen={handleProjectOpen}
                        projects={projects}
                        mostVisitedProjectId={mostVisitedProjectId}
                        userRole={sistemaUser?.role}
                        showMcpSetup={showMcpSetup}
                    />
                )
        }
    }, [
        activeProject?.nombre,
        activeProjectId,
        activeView,
        allEvents,
        allEventsError,
        allEventsLoading,
        allTasks,
        allTasksLoading,
        calendarDate,
        handleAssignTask,
        handleProjectOpen,
        handleScheduleTask,
        handleTaskClick,
        handleToggleComplete,
        handleViewChange,
        hashProjects,
        isAdmin,
        isProjectView,
        mostVisitedProjectId,
        projectWorkspaceSection,
        projects,
        projectsLoading,
        refreshAllEvents,
        refreshAllTasks,
        refreshUsers,
        sistemaUser?.nombre,
        sistemaUser?.role,
        sistemaUsers,
        sistemaUsersLoading,
        showMcpSetup,
        teamUsers,
        user?.id,
        handleProjectWorkspaceSectionChange,
    ])

    if (authLoading) {
        return <FullScreen><Loading /></FullScreen>
    }

    if (authError) {
        return (
            <FullScreen>
                <div role="alert">
                    <h1 className="text-xl font-semibold text-sys-strong">No pudimos abrir tu sesión</h1>
                    <p className="mt-2 text-[13px] text-sys-soft">{authError}</p>
                    <div className="mt-6 flex flex-wrap gap-2">
                        <Button variant="primary" onClick={() => { void retryAuth() }}>Volver a intentar</Button>
                        <Button onClick={() => { void signOut() }}>Volver a iniciar sesión</Button>
                    </div>
                </div>
            </FullScreen>
        )
    }

    if (!isAuthenticated) {
        return (
            <FullScreen>
                <h1 className="text-xl font-semibold text-sys-strong">Sistema de gestión de Quepia</h1>
                <p className="mt-2 text-[13px] text-sys-soft">Para entrar necesitás una cuenta del equipo.</p>
                <div className="mt-6 flex flex-wrap items-center gap-2">
                    <Button variant="primary" onClick={() => router.push("/auth/login?redirect=/sistema")}>Iniciar sesión</Button>
                    <Link href="/" className="inline-flex h-8 items-center rounded-md px-3 text-[13px] text-sys-soft hover:bg-sys-line/60 hover:text-sys-strong [@media(pointer:coarse)]:h-10">Volver al sitio</Link>
                </div>
            </FullScreen>
        )
    }

    // Faltan las tablas en la base: solo pasa al instalar.
    if (!tablesExist) {
        return (
            <FullScreen>
                <h1 className="text-xl font-semibold text-sys-strong">Falta configurar la base de datos</h1>
                <p className="mt-2 text-[13px] text-sys-soft">Las tablas del sistema todavía no existen. Para crearlas:</p>
                <ol className="mt-4 list-inside list-decimal space-y-2 text-[13px] text-sys-soft">
                    <li>Abrí el panel de Supabase y entrá a SQL Editor.</li>
                    <li>Ejecutá <code className="text-sys-strong">001_sistema_tables.sql</code>.</li>
                    <li>Ejecutá <code className="text-sys-strong">002_calendar_client_access.sql</code>.</li>
                    <li>Recargá esta página.</li>
                </ol>
                <Button variant="primary" className="mt-6" onClick={() => window.location.reload()}>Recargar página</Button>
            </FullScreen>
        )
    }

    return (
        <div className="flex h-[100svh] min-h-[100svh] overflow-hidden bg-[#0a0a0a]">
            {/* Settings Modal */}
            {showSettingsModal && user?.id && (
                <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
                    <div
                        className="absolute inset-0 bg-black/60"
                        onClick={closeSettings}
                    />
                    <div ref={settingsDialogRef} role="dialog" aria-modal="true" aria-label="Ajustes" className="relative z-10 h-[100svh] w-full overflow-y-auto rounded-t-lg sm:h-auto sm:max-w-md sm:rounded-lg">
                        <NotificationSettings
                            userId={user.id}
                            onClose={closeSettings}
                        />
                    </div>
                </div>
            )}

            {showNotificationsPanel && user?.id && (
                <NotificationsPanel
                    isOpen={showNotificationsPanel}
                    onClose={closeNotificationsPanel}
                    notifications={notifications}
                    loading={notificationsLoading}
                    error={notificationsError}
                    onRetry={() => void refreshNotifications()}
                    unreadCount={unreadNotificationsCount}
                    onMarkAsRead={markAsRead}
                    onMarkAllAsRead={markAllAsRead}
                    onOpenSettings={handleOpenSettings}
                    onNotificationClick={handleNotificationClick}
                />
            )}

            {/* New Project Modal */}
            {showNewProjectModal && (
                <ProjectFormModal
                    key={editingProjectId || "new"}
                    project={editingProjectId ? projectById.get(editingProjectId) ?? null : null}
                    projects={projects}
                    templates={templates}
                    onSave={handleSaveProject}
                    onClose={closeNewProjectModal}
                />
            )}

            {/* Mobile Sidebar Overlay */}
            {
                isMobileSidebarOpen && (
                    <div
                        className="fixed inset-0 bg-black/60 z-40 md:hidden"
                        onClick={closeMobileSidebar}
                    />
                )
            }

            {/* Sidebar */}
            <AppSidebar
                className={cn(
                    "md:flex", // Always show on desktop
                    isMobileSidebarOpen
                        ? "fixed inset-y-0 left-0 z-50 flex shadow-2xl"
                        : "hidden" // Hidden on mobile by default
                )}
                userId={user?.id}
                userName={sistemaUser?.nombre}
                userEmail={user?.email}
                userAvatar={sidebarAvatarUrl}
                userRole={sistemaUser?.role}
                activeView={activeView}
                onViewChange={handleSidebarViewChange}
                activeProject={activeProjectId || undefined}
                onProjectChange={handleSidebarProjectChange}
                onAddProject={handleAddProjectFromSidebar}
                onEditProject={handleEditProject}
                onArchiveProject={handleArchiveProject}
                onManageMembers={(projectId) => setMembersProjectId(projectId)}
                onSignOut={signOut}
                onOpenSettings={handleOpenSettings}
                projects={projects}
                projectsLoading={projectsLoading}
                onClose={closeMobileSidebar}
                collapsed={isSidebarCollapsed && !isMobileSidebarOpen}
                onToggleCollapse={isMobileSidebarOpen ? closeMobileSidebar : toggleSidebarCollapsed}
            />

            {/* Main Content */}
            <div className="flex-1 flex flex-col overflow-hidden min-h-0">
                {/* Top Header */}
                <TopHeader
                    breadcrumb={breadcrumb}
                    onOpenClientProfile={isProjectView ? openClientProfile : undefined}
                    onOpenBriefing={isProjectView ? openBriefingForm : undefined}
                    onOpenDocs={handleOpenDocsForCurrentContext}
                    onOpenSearch={openSearchView}
                    onOpenShare={activeProjectId ? openShareDialog : undefined}
                    onOpenHome={() => handleViewChange("dashboard")}
                    onOpenProject={activeProjectId ? () => handleProjectOpen(activeProjectId) : undefined}
                    onOpenNotifications={openNotificationsPanel}
                    onOpenSettings={handleOpenSettings}
                    onMenuClick={openMobileSidebar}
                    theme={theme}
                    onToggleTheme={toggleTheme}
                    unreadNotifications={unreadNotificationsCount}
                />

                {/* Content Area */}
                {isTaskView && allTasksError && allTasks.length > 0 && (
                    <div role="alert" className="flex items-center justify-between gap-3 border-b border-sys-line px-4 py-2 text-xs text-sys-soft">
                        <span>Estás viendo las tareas de la última carga: no se pudieron actualizar. {allTasksError}</span>
                        <button onClick={() => void refreshAllTasks()} className="min-h-9 shrink-0 rounded-md px-2 text-sys-accent hover:bg-sys-line/60">Reintentar</button>
                    </div>
                )}
                {!isTaskView || allTasks.length > 0 || (!allTasksLoading && !allTasksError) ? content
                    : allTasksError ? (
                        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm text-sys-soft">
                            <p>No se pudieron cargar las tareas. {allTasksError}</p>
                            <button onClick={() => void refreshAllTasks()} className="min-h-10 rounded-lg border border-sys-line px-4 text-sys-strong hover:bg-sys-line/60">Reintentar</button>
                        </div>
                    ) : <ViewFallback />}
            </div>

            {/* Task Detail Modal */}
            {selectedTaskId && (
                <TaskDetailModal
                    taskId={selectedTaskId}
                    isOpen
                    onClose={handleCloseModal}
                    onUpdate={handleModalUpdate}
                    userId={user?.id}
                    taskIds={activeView === "calendar" ? calendarTaskIds : undefined}
                />
            )}

            {/* Client Profile Panel */}
            {
                showClientProfile && activeProjectId && (
                    <ClientProfile
                        projectId={activeProjectId}
                        isOpen={showClientProfile}
                        onClose={() => setShowClientProfile(false)}
                    />
                )
            }

            {/* Briefing Form Modal */}
            {
                showBriefingForm && activeProjectId && (
                    <BriefingForm
                        projectId={activeProjectId}
                        isOpen={showBriefingForm}
                        onClose={() => setShowBriefingForm(false)}
                        loading={briefLoading}
                        loadError={briefError}
                        initialData={brief ? {
                            project_type: brief.project_type,
                            objectives: brief.objectives || "",
                            target_audience: brief.target_audience || "",
                            tone_of_voice: brief.tone_of_voice || "",
                            references: brief.references_text || "",
                            budget: brief.budget || "",
                            timeline: brief.timeline || "",
                            includes_ads: brief.includes_ads,
                            ad_budget: brief.ad_budget || "",
                            platforms: brief.platforms || [],
                            keep_existing_brand: brief.keep_existing_brand,
                            existing_elements: brief.existing_elements || "",
                            content_frequency: brief.content_frequency || "",
                            key_messages: brief.key_messages || "",
                            brand_name: brief.brand_name || "",
                            industry: brief.industry || "",
                            brand_description: brief.brand_description || "",
                            value_proposition: brief.value_proposition || "",
                            brand_personality: brief.brand_personality || [],
                            visual_style_keywords: brief.visual_style_keywords || [],
                            color_palette: brief.color_palette || [],
                            typography: brief.typography || "",
                            logo_storage_path: brief.logo_storage_path || "",
                            logo_file_name: brief.logo_file_name || "",
                            image_direction: brief.image_direction || "",
                            photography_style: brief.photography_style || "",
                            composition_guidelines: brief.composition_guidelines || "",
                            must_include: brief.must_include || "",
                            avoid_elements: brief.avoid_elements || "",
                            reference_links: brief.reference_links || [],
                            output_formats: brief.output_formats || [],
                            ai_generation_notes: brief.ai_generation_notes || "",
                        } : null}
                        onSave={async (data) => {
                            const success = await saveBrief({
                                project_type: data.project_type,
                                objectives: data.objectives,
                                target_audience: data.target_audience,
                                tone_of_voice: data.tone_of_voice,
                                references_text: data.references,
                                budget: data.budget,
                                timeline: data.timeline,
                                includes_ads: data.includes_ads,
                                ad_budget: data.ad_budget,
                                platforms: data.platforms,
                                keep_existing_brand: data.keep_existing_brand,
                                existing_elements: data.existing_elements,
                                content_frequency: data.content_frequency,
                                key_messages: data.key_messages,
                                brand_name: data.brand_name,
                                industry: data.industry,
                                brand_description: data.brand_description,
                                value_proposition: data.value_proposition,
                                brand_personality: data.brand_personality,
                                visual_style_keywords: data.visual_style_keywords,
                                color_palette: data.color_palette,
                                typography: data.typography,
                                logo_storage_path: data.logo_storage_path,
                                logo_file_name: data.logo_file_name,
                                image_direction: data.image_direction,
                                photography_style: data.photography_style,
                                composition_guidelines: data.composition_guidelines,
                                must_include: data.must_include,
                                avoid_elements: data.avoid_elements,
                                reference_links: data.reference_links,
                                output_formats: data.output_formats,
                                ai_generation_notes: data.ai_generation_notes,
                            })
                            if (success) {
                                setShowBriefingForm(false)
                            }
                            return success
                        }}
                    />
                )
            }
            {/* Project Members Modal */}
            {membersProjectId && user?.id && (
                <ProjectMembersModal
                    isOpen={!!membersProjectId}
                    onClose={() => setMembersProjectId(null)}
                    projectId={membersProjectId}
                    projectName={membersProject?.nombre || "Proyecto"}
                    currentUserId={user.id}
                    ownerId={membersProject?.owner_id || ""}
                />
            )}
        </div >
    )
}
