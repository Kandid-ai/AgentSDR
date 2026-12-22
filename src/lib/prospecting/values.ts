// Wire values from https://prospeo.io/api-docs/filters-documentation#enum-values-reference
// and /api-docs/enum/departments, including the sub-departments. Keep their original spelling.
export const seniorities = [
  "Founder/Owner", "C-Suite", "Partner", "Vice President", "Head", "Director", "Manager", "Senior", "Entry",
  "Intern",
];

export const departments = [
  "C-Suite", "Chief Executive", "Finance Executive", "Founder", "Human Resources Executive",
  "Information Technology Executive", "Legal Executive", "Marketing Executive", "Medical & Health Executive",
  "Operations Executive", "Sales Leader", "Product", "Product Development", "Product Management",
  "Other Product", "Engineering & Technical", "Artificial Intelligence / Machine Learning", "Bioengineering",
  "Biometrics", "Business Intelligence", "Chemical Engineering", "Data Science & Analysis", "DevOps",
  "Digital Transformation", "Emerging Technology / Innovation", "Industrial Engineering", "Mechanic",
  "Mobile Development", "Project Management", "Research & Development", "Scrum Master / Agile Coach",
  "Software Development", "Technician", "Technology Operations", "Test / Quality Assurance", "Design",
  "Other Design", "Graphic / Visual / Brand Design", "Education & Coaching", "Teacher", "Superintendent",
  "Professor", "Coach / Trainer", "Finance", "Financial Reporting", "Financial Systems", "Accounting",
  "Finance & Banking", "Financial Planning, Strategy & Analysis", "Internal Audit & Control",
  "Investor Relations", "Mergers & Acquisitions", "Real Estate Finance", "Financial Risk",
  "Sourcing / Procurement", "Tax", "Treasury", "Human Resources", "Compensation & Benefits",
  "Culture, Diversity & Inclusion", "Health & Safety", "Other Human Resources", "HR Business Partner",
  "Learning & Development", "Organizational Development", "Recruiting & Talent Acquisition",
  "Talent Management", "Workforce Management", "People Operations", "Information Technology",
  "Cloud Engineering", "Data Center", "Data Warehouse", "Database Administration", "eCommerce Development",
  "Help Desk / Desktop Services", "Information Security", "IT Asset Management", "IT Audit / IT Compliance",
  "IT Recruitement", "IT Procurement", "IT Strategy", "IT Training", "Networking", "Technical Lead",
  "Quality Assurance", "Retail / Store Systems", "Servers", "Disaster Recovery", "Telecommunications", "Legal",
  "Compliance", "Contracts", "Corporate Secretary", "eDiscovery", "Ethics", "Governance",
  "Governmental Affairs & Regulatory Law", "Intellectual Property & Patent", "Labor & Employment",
  "Lawyer / Attorney", "Other Legal", "Legal Counsel", "Legal Operations", "Litigation", "Privacy", "Marketing",
  "Advertising", "Brand Management", "Content Marketing", "Customer Experience", "Customer Marketing",
  "Growth & Demand Generation", "Digital Marketing", "eCommerce Marketing", "Event & Field Marketing",
  "Lead Generation", "Marketing Operations", "Product Marketing", "Public Relations", "SEO",
  "Social Media Marketing", "Technical Marketing", "Medical & Health", "Anesthesiology", "Chiropractics",
  "Clinical Systems", "Dentistry", "Dermatology", "Doctors / Physicians", "Epidemiology", "Fire Responder",
  "Infectious Disease", "Medical Administration", "Medical Education & Training", "Clinical Research",
  "Neurology", "Nursing", "Nutrition & Dietetics", "Obstetrics / Gynecology", "Oncology", "Opthalmology",
  "Optometry", "Orthopedics", "Radiology", "Public Health", "Psychology", "Psychiatry", "Physical Therapy",
  "Pharmacy", "Pediatrics", "Pathology", "Consulting", "Consultant", "Sales", "Other Sales", "Sales Training",
  "Sales Operations", "Sales Engineering", "Sales Enablement", "Revenue Operations", "Partnerships",
  "Sales Development", "Account Executive", "Field / Outside Sales", "Customer Success",
  "Customer Retention & Development", "Channel Sales", "Account Management", "Operations", "Supply Chain",
  "Store Operations", "Safety", "Real Estate", "Quality Management", "Physical Security", "Office Operations",
  "Logistics", "Leasing", "Facilities Management", "Customer Service / Support", "Corporate Strategy",
  "Construction", "Call Center",
];

export const growthDepartments = [
  "Medical", "Sales", "HR", "Legal", "Marketing", "Finance", "Technical", "Consulting", "Operations", "Product",
  "General management", "Administrative", "Customer service", "Project management", "Design / UI / UX",
  "Research", "Trades", "Real estate", "Education",
];

export const degrees = [
  "high school", "associate", "bachelors", "masters", "mba", "phd", "professional", "diploma", "vocational",
  "other",
];

export const employeeRanges = [
  "1-10", "11-20", "21-50", "51-100", "101-200", "201-500", "501-1000", "1001-2000", "2001-5000", "5001-10000",
  "10000+",
];

export const revenue = [
  "<100K", "100K", "500K", "1M", "5M", "10M", "25M", "50M", "100M", "250M", "500M", "1B", "5B", "10B+",
];

export const subtypes = [
  "SaaS", "Marketplace", "E-commerce", "Agency", "Consulting", "Manufacturing", "Media/Publisher", "Education",
  "Non-Profit", "Government", "FinTech", "HealthTech", "AI/ML", "Hardware", "Professional Services", "Platform",
  "Data/Analytics", "Franchise", "Logistics", "Real Estate", "Legal", "Insurance", "Retail", "Hospitality",
  "Food & Beverage", "Construction", "Telecommunications",
];

export const businessModels = [
  "b2b", "b2c", "b2b2c", "d2c", "marketplace", "franchise", "non_profit", "government",
];

export const newsCategories = [
  "Funding & Investment", "Mergers & Acquisitions", "Product Launch", "Partnership", "Expansion",
  "Layoffs & Restructuring", "IPO", "Leadership Change", "Legal & Regulatory", "Awards & Recognition",
];

export const executiveEvents = [
  "CEO Departed", "CEO Appointed", "CTO Departed", "CTO Appointed", "CFO Departed", "CFO Appointed",
  "COO Departed", "COO Appointed", "CMO Departed", "CMO Appointed", "CRO Departed", "CRO Appointed",
  "VP of Sales Departed", "VP of Sales Appointed", "VP of Marketing Departed", "VP of Marketing Appointed",
  "VP of Engineering Departed", "VP of Engineering Appointed", "Any C-Level Departed", "Any C-Level Appointed",
  "Any VP Departed", "Any VP Appointed", "Any Director Departed", "Any Director Appointed",
];

export const targetDepartments = [
  "Engineering", "Sales", "Marketing", "Finance", "HR", "Operations", "IT", "Legal", "Customer Success",
  "Procurement", "Data", "Security", "Design", "SMB Owners", "Consumers",
];

export const targetSizes = [
  "micro", "smb", "midmarket", "enterprise", "large_enterprise",
];

export const stages = [
  "Series unknown", "Pre seed", "Seed", "Series A", "Series B", "Series C", "Series D", "Series E-J", "Grant",
  "Angel", "Private equity", "Debt financing", "Non equity assistance", "Post IPO equity", "Undisclosed",
  "Post IPO debt", "Product crowdfunding", "Equity crowdfunding", "Corporate round", "Convertible note",
  "Secondary market", "Initial coin offering", "Post IPO secondary",
];

export const providers = [
  "Microsoft", "Google", "Proofpoint", "Mimecast", "Other",
];
