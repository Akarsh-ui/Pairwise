# Pairwise – Real-Time Mentor–Student Collaboration Platform

\<p align="center">  <img src="./screenshots/login-signup.png" alt="Pairwise login and signup interface" width="100%" />
<img src="./screenshots/mentor-dashboard.png" alt="Pairwise mentor dashboard" width="100%" />
<img src="./screenshots/student-dashboard.png" alt="Pairwise student dashboard" width="100%" />
<img src="./screenshots/session-management.png" alt="Pairwise session management interface" width="100%" />
<img src="./screenshots/code-editor.png" alt="Pairwise collaborative code editor" width="100%" />
<img src="./screenshots/live-meeting.png" alt="Pairwise live meeting interface" width="100%" />

\<p align="center">   \<b>A collaborative learning environment connecting mentors and students through live coding, video communication, and real-time interaction.\</b> \</p>

\<p align="center">
&#x20; \<a href="[https://pairwise-lpn4.onrender.com/](https://pairwise-lpn4.onrender.com/)">
&#x20;   \<img src="[https://img.shields.io/badge/🚀%20LIVE%20DEMO-Visit%20Pairwise-orange?style=for-the-badge](https://img.shields.io/badge/🚀%20LIVE%20DEMO-Visit%20Pairwise-orange?style=for-the-badge)" alt="Live Demo" />
&#x20; \</a>
\</p>

---

## 📌 Table of Contents

- [Introduction](#-introduction)
- [Problem Statement](#-problem-statement)
- [Research and Motivation](#-research-and-motivation)
- [Project Objectives](#-project-objectives)
- [Key Features](#-key-features)
- [Application Screenshots](#-application-screenshots)
- [System Architecture](#-system-architecture)
- [Application Workflow](#-application-workflow)
- [Technology Stack](#-technology-stack)
- [Real-Time Collaboration](#-real-time-collaboration)
- [Database Design](#-database-design)
- [Authentication and Security](#-authentication-and-security)
- [Project Structure](#-project-structure)
- [Installation and Setup](#-installation-and-setup)
- [Environment Configuration](#-environment-configuration)
- [Deployment](#-deployment)
- [Future Scope](#-future-scope)
- [Contributing](#-contributing)
- [License](#-license)

---

## 📖 Introduction

**Pairwise** is a real-time mentor–student collaboration platform designed to make online learning more interactive, practical, and accessible.

Traditional online learning platforms often separate communication, coding practice, and mentorship into different tools. Pairwise brings these essential activities together in one collaborative workspace.

Mentors can schedule sessions, invite students, guide them through programming problems, and collaborate using a shared code editor. Students can join scheduled sessions, communicate with their mentors, and work on code in real time.

The platform combines live coding, video calls, persistent session management, and real-time messaging to create a unified digital mentorship experience.

## ❗ Problem Statement

Online mentorship frequently faces several challenges:

- **Fragmented tools:** Students and mentors often switch between separate applications for video calls, messaging, and coding.
- **Limited practical interaction:** Traditional online learning environments may not provide a shared programming workspace.
- **Communication gaps:** Explaining programming concepts remotely can be difficult without real-time collaboration.
- **Session management:** Scheduling, joining, and managing mentorship sessions can become inconvenient.
- **Collaboration difficulties:** Sharing code through screenshots or messages does not provide an effective collaborative development experience.

Pairwise addresses these challenges by integrating communication, coding, and session management into one platform.

## 🔬 Research and Motivation

The project is motivated by the growing importance of interactive and collaborative learning in software education.

The design draws on several established technical concepts:

| Area                       | Concept Applied                                              |
| -------------------------- | ------------------------------------------------------------ |
| Collaborative learning     | Direct mentor–student interaction                            |
| Real-time communication    | WebRTC-based audio and video                                 |
| Distributed collaboration  | Yjs shared document synchronization                          |
| Event-driven architecture  | Socket.IO communication                                      |
| Secure authentication      | Firebase Authentication and server-side session verification |
| Relational data management | PostgreSQL and Drizzle ORM                                   |

### Technical Research Areas

**1. Real-Time Communication**

WebRTC provides browser-based peer-to-peer audio and video communication. It enables participants to communicate without relying on a traditional centralized media-streaming architecture.

**2. Collaborative Code Editing**

Yjs is a CRDT-based framework that helps multiple participants edit shared documents while synchronizing changes and resolving concurrent updates.

**3. Event-Driven Communication**

Socket.IO enables real-time, bidirectional communication between clients and the server. It supports session events, chat messages, collaborative document updates, and participant state.

**4. Secure Application Architecture**

The platform uses authentication, authorization, session validation, and role-based permissions to ensure that users can only perform actions permitted by their roles.

*Note: These are the technical foundations and design concepts used in the project, not claims of a formal academic literature review or benchmark study.*

## 🎯 Project Objectives

1. Build a unified platform for online mentorship.
2. Enable mentors to create and manage mentorship sessions.
3. Provide real-time collaborative code editing.
4. Integrate audio and video communication.
5. Support instant messaging during sessions.
6. Enforce role-based access control.
7. Store user profiles, mentorship relationships, and session records securely.
8. Provide a responsive and user-friendly interface.

## ✨ Key Features

### 👨‍🏫 Mentor Dashboard

- Manage connected students.
- Schedule mentorship sessions.
- Generate and share invitation links.
- Monitor scheduled and ongoing sessions.
- Start and manage sessions.

### 👨‍🎓 Student Dashboard

- View scheduled mentorship sessions.
- Access mentor invitations.
- Join sessions when they become active.
- View previous session records.

### 💻 Collaborative Code Editor

- Shared Monaco Editor workspace.
- Real-time code synchronization using Yjs.
- Multiple programming language support.
- Collaborative editing with participant awareness.
- Live cursor and selection indicators.

### 📹 Audio and Video Communication

- Real-time audio and video using WebRTC.
- Microphone and camera controls.
- Peer-to-peer media communication.
- Socket.IO signaling for connection establishment.

### 💬 Real-Time Chat

- Instant messaging between participants.
- Session-scoped communication.
- Persistent chat during active sessions.
- Session data cleanup after completion.

### 🔐 Authentication and Authorization

- Email and password authentication.
- Google authentication through Firebase, where enabled.
- Secure password hashing using scrypt.
- Token-based session verification.
- Role-based permissions for mentors and students.
- Protected API routes and session operations.

---

## 🖼️ Application Screenshots

The following screenshots demonstrate the main user interfaces and collaborative features of Pairwise.

All screenshots are stored in the `screenshots/` directory of this repository.

### 1. Login and Signup

\<table>
&#x20; \<tr>
&#x20;   \<td width="55%">
&#x20;     \<img src="./screenshots/01-login-signup.png" alt="Pairwise login and signup interface" width="100%" />
&#x20;   \</td>
&#x20;   \<td width="45%">
&#x20;     \<b>Authentication Interface\</b>
&#x20;     \<p>The login and signup interface provides users with access to the Pairwise platform. It supports account registration and authentication, allowing mentors and students to securely access their respective workspaces.\</p>
&#x20;   \</td>
&#x20; \</tr>
\</table>

### 2. Mentor Dashboard

\<table>
&#x20; \<tr>
&#x20;   \<td width="55%">
&#x20;     \<img src="./screenshots/02-mentor-dashboard.png" alt="Pairwise mentor dashboard" width="100%" />
&#x20;   \</td>
&#x20;   \<td width="45%">
&#x20;     \<b>Mentor Workspace\</b>
&#x20;     \<p>The mentor dashboard provides an overview of connected students, scheduled mentorship sessions, and session activities. Mentors can manage their mentorship workflow from a centralized interface.\</p>
&#x20;   \</td>
&#x20; \</tr>
\</table>

### 3. Student Dashboard

\<table>
&#x20; \<tr>
&#x20;   \<td width="55%">
&#x20;     \<img src="./screenshots/03-student-dashboard.png" alt="Pairwise student dashboard" width="100%" />
&#x20;   \</td>
&#x20;   \<td width="45%">
&#x20;     \<b>Student Workspace\</b>
&#x20;     \<p>The student dashboard displays relevant mentorship information and upcoming sessions. Students can view their scheduled meetings and access active sessions when they are made available by their mentors.\</p>
&#x20;   \</td>
&#x20; \</tr>
\</table>

### 4. Session Management

\<table>
&#x20; \<tr>
&#x20;   \<td width="55%">
&#x20;     \<img src="./screenshots/04-session-management.png" alt="Pairwise session management interface" width="100%" />
&#x20;   \</td>
&#x20;   \<td width="45%">
&#x20;     \<b>Session Scheduling and Management\</b>
&#x20;     \<p>Mentors can create mentorship sessions, schedule meetings, manage session details, and generate invitation links for students. The session lifecycle is managed through role-based permissions.\</p>
&#x20;   \</td>
&#x20; \</tr>
\</table>

### 5. Collaborative Code Editor

\<table>
&#x20; \<tr>
&#x20;   \<td width="55%">
&#x20;     \<img src="./screenshots/05-collaborative-code-editor.png" alt="Pairwise collaborative code editor" width="100%" />
&#x20;   \</td>
&#x20;   \<td width="45%">
&#x20;     \<b>Real-Time Coding Workspace\</b>
&#x20;     \<p>The shared coding workspace uses Monaco Editor and Yjs to support collaborative programming. Changes made by one participant are synchronized with the other participant in real time.\</p>
&#x20;   \</td>
&#x20; \</tr>
\</table>

### 6. Live Meeting and Communication

\<table>
&#x20; \<tr>
&#x20;   \<td width="55%">
&#x20;     \<img src="./screenshots/06-live-meeting.png" alt="Pairwise live meeting interface" width="100%" />
&#x20;   \</td>
&#x20;   \<td width="45%">
&#x20;     \<b>Live Collaboration Session\</b>
&#x20;     \<p>The meeting interface brings mentor–student communication together through WebRTC-based audio/video and real-time messaging. Participants can communicate while working in their shared session workspace.\</p>
&#x20;   \</td>
&#x20; \</tr>
\</table>

---

## 🏗️ System Architecture

Pairwise follows a client-server architecture with a relational database and real-time communication services.

```mermaid
flowchart TB
    U1["Mentor"]
    U2["Student"]

    subgraph Frontend["Frontend - React Application"]
        UI["Dashboard and User Interface"]
        ED["Monaco Code Editor"]
        CHAT["Real-Time Chat"]
        CALL["Audio / Video Interface"]
    end

    subgraph Backend["Backend - Express Server"]
        API["REST API"]
        AUTH["Authentication and Authorization"]
        SOCKET["Socket.IO Server"]
        SESSION["Session Management"]
    end

    subgraph Services["Communication and Collaboration"]
        YJS["Yjs Document Synchronization"]
        WEBRTC["WebRTC Media Connection"]
    end

    DB[("PostgreSQL Database")]
    FIREBASE["Firebase Authentication"]

    U1 --> UI
    U2 --> UI
    UI --> ED
    UI --> CHAT
    UI --> CALL

    UI --> API
    API --> AUTH
    AUTH --> FIREBASE
    API --> SESSION
    SESSION --> DB

    UI <--> SOCKET
    SOCKET <--> YJS
    SOCKET --> WEBRTC
    API --> DB
```

### Architecture Explanation

| Layer                | Responsibility                                     |
| -------------------- | -------------------------------------------------- |
| Presentation Layer   | Dashboards, code editor, chat, and video interface |
| API Layer            | Handles application requests and business logic    |
| Authentication Layer | Verifies users and controls access                 |
| Real-Time Layer      | Handles Socket.IO events and collaboration         |
| Collaboration Layer  | Synchronizes shared code using Yjs                 |
| Communication Layer  | Establishes audio/video using WebRTC               |
| Data Layer           | Stores application data in PostgreSQL              |

## 🔄 Application Workflow

```mermaid
flowchart TD
    A["Open Pairwise"] --> B["Register or Sign In"]
    B --> C["Authentication Verification"]
    C --> D{"User Role?"}

    D -->|Mentor| E["Mentor Dashboard"]
    D -->|Student| F["Student Dashboard"]

    E --> G["Create Mentorship Session"]
    G --> H["Generate Invitation"]
    H --> I["Student Receives Session"]

    I --> J["Mentor Starts Session"]
    J --> K["Student Joins Active Session"]

    K --> L["Collaborative Workspace"]
    L --> M["Live Code Editing"]
    L --> N["Audio / Video Call"]
    L --> O["Real-Time Chat"]

    M --> P["Mentor Ends Session"]
    N --> P
    O --> P

    P --> Q["Save Session History"]
    Q --> R["Clean Up Temporary Session Data"]
```

### Typical Session Lifecycle

1. A mentor signs in and creates a mentorship session.
2. The mentor generates an invitation for a student.
3. The student receives the scheduled session in their dashboard.
4. The mentor starts the session.
5. The student joins the active session.
6. Both participants collaborate through code editing, chat, and audio/video.
7. The mentor ends the session.
8. The application records session history and removes temporary collaboration data.

---

## 🛠️ Technology Stack

### Frontend

| Technology    | Purpose                                |
| ------------- | -------------------------------------- |
| React         | Component-based user interface         |
| TypeScript    | Type safety and maintainable code      |
| Vite          | Development server and build tooling   |
| Tailwind CSS  | Styling and responsive layouts         |
| Monaco Editor | Interactive code editor                |
| Yjs           | Collaborative document synchronization |

### Backend

| Technology  | Purpose                                    |
| ----------- | ------------------------------------------ |
| Node.js     | JavaScript runtime                         |
| Express.js  | REST API and server-side application logic |
| TypeScript  | Backend type safety                        |
| Socket.IO   | Real-time bidirectional communication      |
| Drizzle ORM | Database queries and schema management     |

### Database and Authentication

| Technology              | Purpose                    |
| ----------------------- | -------------------------- |
| PostgreSQL              | Relational database        |
| Neon                    | Managed PostgreSQL hosting |
| Firebase Authentication | User authentication        |
| scrypt                  | Password hashing           |
| JWT                     | Token-based authentication |

### Real-Time Communication

| Technology    | Purpose                                  |
| ------------- | ---------------------------------------- |
| WebRTC        | Peer-to-peer audio/video                 |
| Socket.IO     | Signaling and real-time events           |
| Yjs           | Conflict-resilient collaborative editing |
| Monaco Editor | Shared programming workspace             |

### Development and Deployment

| Tool               | Purpose                 |
| ------------------ | ----------------------- |
| Visual Studio Code | Development environment |
| Git                | Version control         |
| GitHub             | Source code hosting     |
| Render             | Application deployment  |
| Neon               | Cloud database hosting  |

---

## ⚡ Real-Time Collaboration

Real-time collaboration is one of the central components of Pairwise.

### 1. Collaborative Code Editing

Pairwise uses Monaco Editor for the programming interface and Yjs for synchronizing document changes.

Yjs uses Conflict-free Replicated Data Types (CRDTs) to support concurrent editing. This allows multiple participants to work on a shared document while keeping their document states synchronized.

### 2. Socket.IO Communication

Socket.IO manages real-time application events, including:

- Session joining and leaving.
- Collaborative document synchronization.
- Chat messages.
- Participant presence and awareness.
- WebRTC signaling events.

### 3. WebRTC Communication

WebRTC handles peer-to-peer audio and video communication.

The signaling process is coordinated through Socket.IO, allowing participants to exchange the information needed to establish a media connection.

```mermaid
sequenceDiagram
    participant M as Mentor
    participant S as Server
    participant Y as Yjs Collaboration
    participant ST as Student
    participant W as WebRTC

    M->>S: Join active session
    ST->>S: Join active session

    M->>Y: Edit shared code
    Y->>S: Synchronize document update
    S->>ST: Broadcast update
    ST->>Y: Apply document update

    M->>S: Send WebRTC signaling data
    S->>ST: Forward signaling data
    ST->>S: Return signaling response
    S->>M: Forward signaling response

    M<->>W: Peer audio/video
    ST<->>W: Peer audio/video
```

---

## 🗄️ Database Design

Pairwise uses PostgreSQL as its relational database, with Drizzle ORM for schema definition and database operations.

The application includes the following main data entities:

| Table             | Responsibility                        |
| ----------------- | ------------------------------------- |
| `users`           | User identity and account information |
| `profiles`        | User profile information              |
| `mentor_students` | Mentor–student relationships          |
| `sessions`        | Mentorship session details and status |
| `messages`        | Session-related chat messages         |
| `code_documents`  | Collaborative code document data      |

### Entity Relationship Diagram

```mermaid
erDiagram
    USERS ||--o| PROFILES : has
    USERS ||--o{ MENTOR_STUDENTS : mentor
    USERS ||--o{ MENTOR_STUDENTS : student
    USERS ||--o{ SESSIONS : creates
    SESSIONS ||--o{ MESSAGES : contains
    SESSIONS ||--o{ CODE_DOCUMENTS : contains

    USERS {
        uuid id PK
        string email
    }

    PROFILES {
        uuid id PK
        uuid user_id FK
    }

    MENTOR_STUDENTS {
        uuid id PK
        uuid mentor_id FK
        uuid student_id FK
    }

    SESSIONS {
        uuid id PK
        uuid mentor_id FK
        string status
    }

    MESSAGES {
        uuid id PK
        uuid session_id FK
        uuid sender_id FK
    }

    CODE_DOCUMENTS {
        uuid id PK
        uuid session_id FK
    }
```

*The diagram represents the conceptual relationships. Refer to the actual Drizzle schema for exact column definitions and constraints.*

### Data Lifecycle

- User and profile information is stored persistently.
- Mentor–student relationships are maintained in the database.
- Session records are retained for session history.
- Active session collaboration data is temporary.
- Chat and code collaboration data are cleaned up when a session ends.

---

## 🔒 Authentication and Security

Security is an important part of Pairwise's architecture.

### Authentication

- Firebase Authentication supports user identity verification.
- Email/password authentication is supported.
- Passwords are hashed using scrypt.
- Server-side token verification protects authenticated operations.

### Authorization

- Mentor and student roles have separate permissions.
- Students cannot create mentorship sessions or invite other students.
- Students cannot start or end sessions.
- Only authorized mentors can manage session operations.
- Collaborative code-editing permissions are enforced on the server.

### Additional Security Measures

- SHA-256 hashing for invitation tokens.
- Parameterized database queries through Drizzle ORM.
- Session-scoped access to collaborative resources.
- Protected API routes.
- Server-side validation of user permissions.

---

## 📁 Project Structure

The project follows a modular full-stack structure.

```text
Pairwise/
│
├── screenshots/
│   ├── 01-login-signup.png
│   ├── 02-mentor-dashboard.png
│   ├── 03-student-dashboard.png
│   ├── 04-session-management.png
│   ├── 05-collaborative-code-editor.png
│   └── 06-live-meeting.png
│
├── src/
│   ├── components/       # Reusable UI components
│   ├── pages/            # Application pages
│   ├── hooks/             # Custom React hooks
│   ├── contexts/          # Application context
│   ├── db/                # Database schema and configuration
│   ├── server/            # API and Socket.IO logic
│   ├── services/          # Application service modules
│   ├── assets/            # Static assets
│   └── ...
│
├── public/                # Public static files
├── server.ts              # Express and HTTP server entry point
├── vite.config.ts         # Vite configuration
├── package.json           # Dependencies and scripts
├── .env.example           # Environment variable template
├── .gitignore
└── README.md
```

*The structure above is a high-level overview. Actual folders and files may differ depending on the final repository structure.*

---

## 💻 Installation and Setup

Follow these steps to run Pairwise locally.

### Prerequisites

Make sure you have installed:

- Node.js 20 or later.
- npm.
- Git.
- A PostgreSQL database (local or Neon).
- Firebase project configuration.

### 1. Clone the Repository

```bash
git clone https://github.com/Akarsh-ui/Pairwise.git
```

### 2. Navigate to the Project

```bash
cd Pairwise
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Configure Environment Variables

Create a `.env` file in the project root using `.env.example` as a reference.

Add your database connection, application URL, and authentication secrets.

### 5. Initialize the Database

```bash
npx drizzle-kit push --config=src/db/drizzle.config.ts
```

Run this when setting up a new database or when the schema needs to be synchronized.

### 6. Start the Application

```bash
npm run start
```

Use the development script defined in `package.json` if your project provides a separate development command.

### 7. Open the Application

```text
http://localhost:3000
```

---

## ⚙️ Environment Configuration

Pairwise uses environment variables for application configuration.

Create a `.env` file using `.env.example`.

Common configuration variables include:

| Variable                    | Description                            |
| --------------------------- | -------------------------------------- |
| `NODE_ENV`                  | Application environment                |
| `PORT`                      | Server port                            |
| `APP_URL`                   | Public application URL                 |
| `CORS_ORIGIN`               | Allowed frontend origin                |
| `SESSION_SECRET`            | Secret used for session/token security |
| `DATABASE_URL`              | PostgreSQL connection string           |
| `PG_SSL`                    | PostgreSQL SSL configuration           |
| `FIREBASE_PROJECT_ID`       | Firebase project identifier            |
| `VITE_FIREBASE_API_KEY`     | Firebase client API key                |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase authentication domain         |
| `VITE_FIREBASE_PROJECT_ID`  | Firebase client project identifier     |
| `VITE_FIREBASE_APP_ID`      | Firebase application identifier        |

Additional optional variables may be required for TURN or external code execution services.

**Important:** Never commit `.env`, database passwords, service-account private keys, or other secrets to GitHub.

---

## 🚀 Deployment

Pairwise is deployed using Render for the application server and Neon for PostgreSQL hosting.

### Deployment Architecture

```mermaid
flowchart TB
    USER["User Browser"]

    subgraph Cloud["Cloud Deployment"]
        RENDER["Render Web Service"]
        NEON[("Neon PostgreSQL")]
    end

    USER <-->|HTTPS| RENDER
    RENDER <-->|PostgreSQL Connection| NEON
```

### Deployment Components

| Service  | Responsibility                     |
| -------- | ---------------------------------- |
| GitHub   | Source code repository             |
| Render   | Hosting the full-stack application |
| Neon     | Managed PostgreSQL database        |
| Firebase | Authentication services            |

### Live Application

**Live Demo:** [https://pairwise-lpn4.onrender.com/](https://pairwise-lpn4.onrender.com/)

The application may take a short time to respond after inactivity because the free hosting service can put inactive instances to sleep.

---

## 🔮 Future Scope

Pairwise can be extended with several additional capabilities:

1. **Session Recording:** Optional recording and playback of mentorship sessions with participant consent.
2. **AI-Powered Coding Assistance:** Intelligent code explanations, suggestions, and debugging support.
3. **Code Execution and Testing:** Integrated execution environments with automated test cases.
4. **Session Scheduling Calendar:** Calendar integration and automated reminders.
5. **Progress Tracking:** Student learning analytics and mentorship progress reports.
6. **Group Mentorship:** Support for multiple students in a shared session.
7. **File Sharing:** Secure sharing of learning materials and programming resources.
8. **Session Feedback:** Ratings and feedback after mentorship sessions.

---

## 🤝 Contributing

Contributions, suggestions, and improvements are welcome.

1. Fork the repository.
2. Create a feature branch.
3. Make your changes.
4. Test your changes.
5. Commit and push your updates.
6. Open a Pull Request.

```bash
git checkout -b feature/your-feature
git add .
git commit -m "Add your feature"
git push origin feature/your-feature
```

---

## 📄 License

This project is available for educational and development purposes. Add a formal license file to the repository if you intend to distribute it under a specific open-source license.

---

\<p align="center">
&#x20; \<b>Pairwise – Learn Together. Build Together.\</b>
&#x20; \<br/>
&#x20; Built to make mentorship more interactive, collaborative, and practical.
&#x20; \<br/>\<br/>
&#x20; \<a href="[https://github.com/Akarsh-ui/Pairwise](https://github.com/Akarsh-ui/Pairwise)">GitHub Repository\</a>
&#x20; \&nbsp; • \&nbsp;
&#x20; \<a href="[https://pairwise-lpn4.onrender.com/](https://pairwise-lpn4.onrender.com/)">Live Demo\</a>
\</p>
