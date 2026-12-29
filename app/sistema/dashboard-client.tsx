"use client"

import { useState, useEffect, useRef, useCallback, useMemo } from "react"
import dynamic from "next/dynamic"
import { useRouter, useSearchParams } from "next/navigation"
import { motion } from "framer-motion"
import { AppSidebar } from "@/components/sistema/quepia/app-sidebar"
import { TopHeader } from "@/components/sistema/quepia/top-header"
import { useAuth, useProjects, useAllTasks, useAllCalendarEvents, useSistemaUsers, useProjectTemplates, useClientBrief, useNotifications } from "@/lib/sistema/hooks"
import type { Task, ProjectWithChildren, ProjectIcon, SistemaUser } from "@/types/sistema"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { SistemaNotification } from "@/lib/sistema/hooks/useNotifications"
import { Loader2 } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { getLocalDateKey, getTaskDeadlineDateKey, shiftDateKey, toTaskDeadlineTimestamp, formatRelativeDateKey } from "@/lib/sistema/task-deadlines"
import { notifyTaskAssignment } from "@/lib/sistema/actions/notifications"
import { resolveDashboardRoute, VIEW_LABELS } from "@/lib/sistema/navigation"
import { flattenWorkProjects } from "@/lib/sistema/project-tree"
import { useToast } from "@/components/ui/toast-provider"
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

const ViewFallback = () => (
    <div className="flex flex-1 items-center justify-center p-6 text-white/50">
        <Loader2 className="h-5 w-5 animate-spin" />
    </div>
)

const ModalFallback = () => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
        <Loader2 className="h-6 w-6 animate-spin text-white/70" />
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
    { loading: () => <div className="p-6 text-white/50">Cargando publicaciones…</div> },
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
const LogoPicker = dynamic(
    () => import("@/components/sistema/quepia/logo-picker").then((mod) => mod.LogoPicker),
    { loading: () => null }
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

const NEW_PROJECT_COLORS = ["#dc4a3e", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899"] as const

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
    const [newProjectName, setNewProjectName] = useState("")
    const [newProjectLogo, setNewProjectLogo] = useState("")
    const [newProjectColor, setNewProjectColor] = useState("#dc4a3e")
    const [newProjectParentId, setNewProjectParentId] = useState<string | null>(null)
    const [newProjectType, setNewProjectType] = useState<ProjectIcon>("hash")
    const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null)
    const [creatingProject, setCreatingProject] = useState(false)
    const [editingProjectId, setEditingProjectId] = useState<string | null>(null)
    const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false)
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)
    const sidebarPrefHydrated = useRef(false)
    const [newProjectIcon, setNewProjectIcon] = useState<ProjectIcon | null>(null)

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

    const { projects, deleteProject, createProject, updateProject, refresh: refreshProjects, loading: projectsLoading } = useProjects(user?.id)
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
    const { brief, saveBrief } = useClientBrief(briefingProjectId)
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
            return projectWorkspaceSection === "intelligence" ? [projectName, "Inteligencia"] : [projectName]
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

    const handleDeleteProject = async (projectId: string) => {
        await deleteProject(projectId)
        if (activeProjectId === projectId) {
            handleViewChange("dashboard")
        }
    }

    const handleEditProject = (projectId: string) => {
        const project = projectById.get(projectId)
        if (!project) return

        setEditingProjectId(projectId)
        setNewProjectName(project.nombre)
        setNewProjectColor(project.color)
        setNewProjectLogo(project.logo_url || "")
        // Handle icon if needed, though project.icon is used for "folder" vs "hash"
        // We might want to store the lucide icon name in a separate field or reuse logic
        setNewProjectType(project.icon === "folder" ? "folder" : "hash")
        setNewProjectParentId(project.parent_id || null)
        setShowNewProjectModal(true)
    }

    const resetNewProjectForm = useCallback(() => {
        setNewProjectName("")
        setNewProjectLogo("")
        setNewProjectParentId(null)
        setSelectedTemplateId(null)
        setNewProjectIcon(null)
    }, [])

    const closeNewProjectModal = useCallback(() => {
        setShowNewProjectModal(false)
        setEditingProjectId(null)
        resetNewProjectForm()
    }, [resetNewProjectForm])

    const openNewProjectModal = useCallback(() => {
        setEditingProjectId(null)
        resetNewProjectForm()
        setShowNewProjectModal(true)
    }, [resetNewProjectForm])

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
            if (section === "intelligence") {
                params.set("section", "intelligence")
            } else {
                params.delete("section")
            }
        })
    }, [activeProjectId, updateDashboardUrl])

    const closeMobileSidebar = useCallback(() => {
        setIsMobileSidebarOpen(false)
    }, [])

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

    const handleCreateProject = async () => {
        if (!newProjectName.trim() || !user?.id) return

        setCreatingProject(true)
        try {
            if (editingProjectId) {
                await updateProject(editingProjectId, {
                    nombre: newProjectName.trim(),
                    color: newProjectColor,
                    // If project icon is set (from LogoPicker), use it. Otherwise use folder/hash type
                    icon: newProjectIcon || newProjectType,
                    parent_id: newProjectParentId,
                    logo_url: newProjectLogo.trim() || null,
                })
                closeNewProjectModal()
            } else if (selectedTemplateId) {
                const projectId = await createProjectFromTemplate(
                    selectedTemplateId,
                    newProjectName.trim(),
                    user.id,
                    newProjectColor,
                    newProjectParentId
                )
                if (projectId) {
                    await refreshProjects(true)
                    closeNewProjectModal()
                }
            } else {
                const newProject = await createProject({
                    nombre: newProjectName.trim(),
                    color: newProjectColor,
                    icon: newProjectIcon || newProjectType,
                    parent_id: newProjectParentId,
                    owner_id: user.id,
                    logo_url: newProjectLogo.trim() || null,
                })

                if (newProject) {
                    closeNewProjectModal()
                }
            }
        } catch (err) {
            console.error("Error creating/updating project:", err)
        }
        setCreatingProject(false)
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
                return <DocsView />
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

    // Show loading while checking auth
    if (authLoading) {
        return (
            <div className="flex h-screen items-center justify-center bg-[#0a0a0a] relative overflow-hidden">
                {/* Subtle gradient background */}
                <div className="absolute inset-0">
                    <div
                        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px]"
                        style={{
                            background: 'radial-gradient(circle, rgba(42,231,228,0.08) 0%, transparent 60%)',
                            filter: 'blur(40px)',
                        }}
                    />
                </div>

                <motion.div
                    className="relative z-10 flex flex-col items-center gap-4"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.5 }}
                >
                    <motion.div
                        className="w-12 h-12 border-2 border-quepia-cyan/20 border-t-quepia-cyan rounded-full"
                        animate={{ rotate: 360 }}
                        transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                    />
                    <span className="text-white/40 text-sm">Cargando...</span>
                </motion.div>
            </div>
        )
    }

    if (authError) {
        return (
            <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#0a0a0a] px-6 text-center" role="alert">
                <p className="text-white/80">{authError}</p>
                <button type="button" onClick={() => { void retryAuth() }} className="rounded-lg border border-white/20 px-4 py-2 text-white hover:bg-white/10">
                    Volver a intentar
                </button>
                <button type="button" onClick={() => { void signOut() }} className="text-sm text-white/50 hover:text-white">
                    Volver a iniciar sesión
                </button>
            </div>
        )
    }

    // Redirect to login if not authenticated
    if (!isAuthenticated) {
        return (
            <div className="flex h-screen items-center justify-center px-4 relative overflow-hidden bg-[#0a0a0a]">
                {/* Animated background */}
                <div className="absolute inset-0">
                    <motion.div
                        className="absolute top-1/4 left-1/4 w-[500px] h-[500px] rounded-full"
                        style={{
                            background: 'radial-gradient(circle, rgba(42,231,228,0.12) 0%, transparent 70%)',
                            filter: 'blur(60px)',
                        }}
                        animate={{
                            scale: [1, 1.2, 1],
                            x: [0, 50, 0],
                            y: [0, -30, 0],
                        }}
                        transition={{
                            duration: 15,
                            repeat: Infinity,
                            ease: 'easeInOut',
                        }}
                    />
                    <motion.div
                        className="absolute bottom-1/4 right-1/4 w-[400px] h-[400px] rounded-full"
                        style={{
                            background: 'radial-gradient(circle, rgba(136,16,120,0.12) 0%, transparent 70%)',
                            filter: 'blur(60px)',
                        }}
                        animate={{
                            scale: [1, 1.3, 1],
                            x: [0, -40, 0],
                            y: [0, 40, 0],
                        }}
                        transition={{
                            duration: 18,
                            repeat: Infinity,
                            ease: 'easeInOut',
                        }}
                    />
                </div>

                {/* Content */}
                <motion.div
                    initial={{ opacity: 0, y: 30 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
                    className="relative z-10 w-full max-w-md"
                >
                    <div className="relative">
                        {/* Glow effect */}
                        <div className="absolute -inset-px bg-gradient-to-b from-white/10 to-transparent rounded-2xl blur-sm" />

                        <div className="relative liquid-glass p-8 md:p-12">
                            {/* Header */}
                            <motion.div
                                initial={{ opacity: 0, y: 20 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.2, duration: 0.6 }}
                                className="text-center mb-10"
                            >
                                {/* Icon */}
                                <motion.div
                                    className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-gradient-to-br from-quepia-purple/20 to-quepia-cyan/20 flex items-center justify-center"
                                    whileHover={{ scale: 1.05, rotate: -5 }}
                                    transition={{ type: 'spring', stiffness: 400 }}
                                >
                                    <svg className="w-8 h-8 text-quepia-cyan" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                                    </svg>
                                </motion.div>

                                <h1 className="font-display text-3xl md:text-4xl font-light text-white mb-3">
                                    Sistema de <span className="text-white/60">Gestión</span>
                                </h1>
                                <p className="text-white/50 text-sm">
                                    Acceso restringido a personal autorizado
                                </p>
                            </motion.div>

                            {/* Login Button */}
                            <motion.button
                                initial={{ opacity: 0, y: 20 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.4, duration: 0.6 }}
                                onClick={() => router.push("/auth/login?redirect=/sistema")}
                                className="group w-full relative overflow-hidden"
                                whileHover={{ scale: 1.02 }}
                                whileTap={{ scale: 0.98 }}
                            >
                                <div className="absolute inset-0 bg-gradient-to-r from-quepia-cyan to-quepia-purple rounded-xl opacity-80 group-hover:opacity-100 transition-opacity" />
                                <div className="relative flex items-center justify-center gap-2 px-6 py-4 rounded-xl">
                                    <span className="text-white font-medium">Iniciar Sesión</span>
                                    <svg
                                        className="w-4 h-4 text-white transition-transform group-hover:translate-x-1"
                                        fill="none"
                                        viewBox="0 0 24 24"
                                        stroke="currentColor"
                                    >
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                                    </svg>
                                </div>
                            </motion.button>

                            {/* Divider */}
                            <motion.div
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                transition={{ delay: 0.5 }}
                                className="flex items-center gap-4 my-8"
                            >
                                <div className="flex-1 h-px bg-white/10" />
                                <span className="text-white/30 text-xs uppercase tracking-wider">o</span>
                                <div className="flex-1 h-px bg-white/10" />
                            </motion.div>

                            {/* Back link */}
                            <motion.a
                                href="/"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                transition={{ delay: 0.6 }}
                                className="flex items-center justify-center gap-2 text-white/40 hover:text-white text-sm transition-colors group"
                            >
                                <svg
                                    className="w-4 h-4 transition-transform group-hover:-translate-x-1"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                                </svg>
                                Volver al sitio
                            </motion.a>
                        </div>
                    </div>
                </motion.div>
            </div>
        )
    }

    // Show database setup instructions if tables don't exist
    if (!tablesExist) {
        return (
            <div className="flex h-screen items-center justify-center px-4 relative overflow-hidden bg-[#0a0a0a]">
                {/* Animated background */}
                <div className="absolute inset-0">
                    <motion.div
                        className="absolute top-1/4 left-1/4 w-[500px] h-[500px] rounded-full"
                        style={{
                            background: 'radial-gradient(circle, rgba(234,179,8,0.08) 0%, transparent 70%)',
                            filter: 'blur(60px)',
                        }}
                        animate={{
                            scale: [1, 1.1, 1],
                        }}
                        transition={{
                            duration: 8,
                            repeat: Infinity,
                            ease: 'easeInOut',
                        }}
                    />
                </div>

                <motion.div
                    initial={{ opacity: 0, y: 30 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
                    className="relative z-10 w-full max-w-lg"
                >
                    <div className="relative">
                        {/* Glow effect */}
                        <div className="absolute -inset-px bg-gradient-to-b from-yellow-500/20 to-transparent rounded-2xl blur-sm" />

                        <div className="relative liquid-glass p-8 md:p-10">
                            {/* Icon */}
                            <motion.div
                                initial={{ opacity: 0, scale: 0.8 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ delay: 0.2 }}
                                className="w-16 h-16 rounded-2xl bg-gradient-to-br from-yellow-500/20 to-orange-500/20 flex items-center justify-center mx-auto mb-6"
                            >
                                <svg className="w-8 h-8 text-yellow-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                </svg>
                            </motion.div>

                            <motion.h1
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.3 }}
                                className="font-display text-2xl md:text-3xl font-light text-white mb-3 text-center"
                            >
                                Configuración <span className="text-yellow-500">Requerida</span>
                            </motion.h1>

                            <motion.p
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                transition={{ delay: 0.4 }}
                                className="text-white/50 text-center mb-8"
                            >
                                Las tablas del sistema no están configuradas en la base de datos.
                            </motion.p>

                            <motion.div
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.5 }}
                                className="bg-white/[0.03] border border-white/10 rounded-xl p-5 mb-6"
                            >
                                <p className="text-sm text-white/70 mb-4 font-medium">Para configurar el sistema:</p>
                                <ol className="text-sm text-white/50 space-y-3 list-decimal list-inside">
                                    <li>Ve al panel de Supabase → SQL Editor</li>
                                    <li>Ejecuta <code className="text-quepia-cyan bg-white/5 px-1.5 py-0.5 rounded text-xs">001_sistema_tables.sql</code></li>
                                    <li>Ejecuta <code className="text-quepia-cyan bg-white/5 px-1.5 py-0.5 rounded text-xs">002_calendar_client_access.sql</code></li>
                                    <li>Recarga esta página</li>
                                </ol>
                            </motion.div>

                            <motion.button
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.6 }}
                                onClick={() => window.location.reload()}
                                whileHover={{ scale: 1.02 }}
                                whileTap={{ scale: 0.98 }}
                                className="w-full relative overflow-hidden group"
                            >
                                <div className="absolute inset-0 bg-gradient-to-r from-quepia-cyan to-quepia-purple rounded-xl opacity-80 group-hover:opacity-100 transition-opacity" />
                                <div className="relative flex items-center justify-center gap-2 px-6 py-4 rounded-xl">
                                    <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                    </svg>
                                    <span className="text-white font-medium">Recargar Página</span>
                                </div>
                            </motion.button>
                        </div>
                    </div>
                </motion.div>
            </div>
        )
    }

    return (
        <div className="flex h-[100svh] min-h-[100svh] overflow-hidden bg-[#0a0a0a] bg-[radial-gradient(circle_at_top,rgba(42,231,228,0.08),transparent_45%)]">
            {/* Settings Modal */}
            {showSettingsModal && user?.id && (
                <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
                    <div
                        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
                        onClick={() => setShowSettingsModal(false)}
                    />
                    <div className="relative z-10 h-[100svh] w-full overflow-y-auto rounded-t-2xl sm:h-auto sm:max-w-md sm:rounded-2xl">
                        <NotificationSettings
                            userId={user.id}
                            onClose={() => setShowSettingsModal(false)}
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
                <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
                    <div
                        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
                        onClick={closeNewProjectModal}
                    />
                    <div className="relative h-[100svh] w-full overflow-y-auto rounded-t-2xl border-0 border-white/10 bg-[#1a1a1a]/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:h-auto sm:max-w-md sm:rounded-2xl sm:border sm:p-6">
                        <h2 className="text-xl font-bold text-white mb-6">
                            {editingProjectId ? "Editar Proyecto" : "Nuevo Cliente"}
                        </h2>

                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">
                                    Nombre del cliente
                                </label>
                                <input
                                    type="text"
                                    value={newProjectName}
                                    onChange={(e) => setNewProjectName(e.target.value)}
                                    placeholder="Ej: Cocacola"
                                    autoFocus
                                    className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition-all duration-200 placeholder:text-white/40 focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/30"
                                />
                            </div>

                            {/* Logo Picker (New) */}
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">
                                    Logo o Icono
                                </label>
                                <LogoPicker
                                    currentLogo={newProjectLogo}
                                    currentIcon={newProjectIcon}
                                    onLogoChange={(url) => {
                                        setNewProjectLogo(url || "")
                                        if (url) setNewProjectIcon(null)
                                    }}
                                    onIconChange={(icon) => {
                                        setNewProjectIcon(icon as ProjectIcon)
                                        // For now we don't save icon to DB in a separate field, 
                                        // keeping it simple or reusing fields if needed.
                                        // But if user picks icon, we clear logo URL
                                    }}
                                />
                            </div>

                            {/* Template selector */}
                            {templates.length > 0 && (
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">
                                        Plantilla (opcional)
                                    </label>
                                    <div className="flex flex-wrap gap-2">
                                        <button
                                            onClick={() => setSelectedTemplateId(null)}
                                            className={`min-h-10 rounded-xl border px-3 py-1.5 text-xs transition-all duration-200 ${!selectedTemplateId
                                                ? "border-quepia-cyan bg-quepia-cyan/10 text-white"
                                                : "border-white/10 text-white/60 hover:border-white/20"
                                                }`}
                                        >
                                            En blanco
                                        </button>
                                        {templates.map((tpl) => (
                                            <button
                                                key={tpl.id}
                                                onClick={() => {
                                                    setSelectedTemplateId(tpl.id)
                                                    setNewProjectType("hash")
                                                    if (tpl.nombre.toLowerCase().includes("youtube")) {
                                                        setNewProjectIcon("video")
                                                    }
                                                }}
                                                className={`min-h-10 rounded-xl border px-3 py-1.5 text-xs transition-all duration-200 ${selectedTemplateId === tpl.id
                                                    ? "border-quepia-cyan bg-quepia-cyan/10 text-white"
                                                    : "border-white/10 text-white/60 hover:border-white/20"
                                                    }`}
                                            >
                                                {tpl.nombre}
                                            </button>
                                        ))}
                                    </div>
                                    {selectedTemplateId && (
                                        <p className="text-[10px] text-white/30 mt-1">
                                            Se crearán las columnas y tareas de la plantilla
                                        </p>
                                    )}
                                </div>
                            )}

                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">
                                    Tipo
                                </label>
                                <div className="flex gap-2">
                                    <button
                                        onClick={() => setNewProjectType("hash")}
                                        className={`min-h-11 flex-1 rounded-xl border px-4 py-2 transition-all duration-200 ${newProjectType === "hash"
                                            ? "border-quepia-cyan bg-quepia-cyan/10 text-white"
                                            : "border-white/10 text-white/60 hover:border-white/20"
                                            }`}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4 inline-block mr-1 -mt-0.5">
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
                                        </svg>
                                        Cliente
                                    </button>
                                    <button
                                        onClick={() => setNewProjectType("folder")}
                                        className={`min-h-11 flex-1 rounded-xl border px-4 py-2 transition-all duration-200 ${newProjectType === "folder"
                                            ? "border-quepia-cyan bg-quepia-cyan/10 text-white"
                                            : "border-white/10 text-white/60 hover:border-white/20"
                                            }`}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4 inline-block mr-1 -mt-0.5">
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z" />
                                        </svg>
                                        Carpeta
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-white/80 mb-2">
                                Color
                            </label>
                            <div className="flex gap-2 flex-wrap">
                                {NEW_PROJECT_COLORS.map(
                                    (color) => (
                                        <button
                                            key={color}
                                            onClick={() => setNewProjectColor(color)}
                                            className={`h-9 w-9 rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${newProjectColor === color ? "scale-110 ring-2 ring-white" : ""
                                                }`}
                                            style={{ backgroundColor: color }}
                                        />
                                    )
                                )}
                            </div>
                        </div>

                        {projects.length > 0 && (
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">
                                    Proyecto padre (opcional)
                                </label>
                                <select
                                    value={newProjectParentId || ""}
                                    onChange={(e) => setNewProjectParentId(e.target.value || null)}
                                    className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition-all duration-200 focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/30"
                                >
                                    <option value="">Sin padre (raíz)</option>
                                    {projects.map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.nombre}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        <div className="flex gap-3 pt-2">
                            <button
                                onClick={closeNewProjectModal}
                                className="min-h-11 flex-1 rounded-xl bg-white/5 px-4 py-3 font-medium text-white/80 transition-all duration-200 hover:bg-white/10"
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={handleCreateProject}
                                disabled={!newProjectName.trim() || creatingProject}
                                className="min-h-11 flex-1 rounded-xl bg-gradient-to-r from-quepia-cyan to-quepia-magenta px-4 py-3 font-medium text-white shadow-sm transition-all duration-200 hover:opacity-90 disabled:opacity-50"
                            >
                                {creatingProject ? (
                                    <Loader2 className="h-5 w-5 animate-spin mx-auto" />
                                ) : (
                                    editingProjectId ? "Guardar" : "Crear"
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Mobile Sidebar Overlay */}
            {
                isMobileSidebarOpen && (
                    <div
                        className="fixed inset-0 bg-black/50 z-40 md:hidden backdrop-blur-sm"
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
                onDeleteProject={handleDeleteProject}
                onManageMembers={(projectId) => setMembersProjectId(projectId)}
                onSignOut={signOut}
                onOpenSettings={handleOpenSettings}
                onOpenNotifications={openNotificationsPanel}
                unreadNotifications={unreadNotificationsCount}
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
                    <div role="alert" className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-2 text-xs text-white/70">
                        <span>Estás viendo las tareas de la última carga: no se pudieron actualizar. {allTasksError}</span>
                        <button onClick={() => void refreshAllTasks()} className="min-h-9 shrink-0 rounded-md px-2 text-quepia-cyan hover:bg-white/[0.06]">Reintentar</button>
                    </div>
                )}
                {!isTaskView || allTasks.length > 0 || (!allTasksLoading && !allTasksError) ? content
                    : allTasksError ? (
                        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm text-white/60">
                            <p>No se pudieron cargar las tareas. {allTasksError}</p>
                            <button onClick={() => void refreshAllTasks()} className="min-h-10 rounded-lg border border-white/[0.12] px-4 text-white/80 hover:bg-white/[0.06]">Reintentar</button>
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
