import React from "react";
import {
  Document,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";
import type { Profile, Resume } from "@/lib/profile";

const styles = StyleSheet.create({
  page: { padding: 38, fontFamily: "Helvetica", color: "#17202a", fontSize: 9.5, lineHeight: 1.4 },
  name: { fontSize: 22, fontFamily: "Helvetica-Bold", marginBottom: 4 },
  contact: { color: "#4b5563", marginBottom: 14 },
  section: { marginTop: 13 },
  heading: {
    fontSize: 10,
    fontFamily: "Helvetica-Bold",
    textTransform: "uppercase",
    letterSpacing: 1.2,
    borderBottomWidth: 0.7,
    borderBottomColor: "#92a09a",
    paddingBottom: 3,
    marginBottom: 6,
  },
  role: { marginBottom: 8 },
  roleTitle: { fontFamily: "Helvetica-Bold", fontSize: 10.5 },
  meta: { color: "#4b5563", marginBottom: 3 },
  bullet: { marginLeft: 9, marginBottom: 2 },
  skills: { lineHeight: 1.6 },
});

function ResumeDocument({ resume, profile }: { resume: Resume; profile: Profile }) {
  const contact = profile.contact_details;
  const contactLine = [
    contact.email,
    contact.phone,
    contact.location,
    contact.linkedin,
    contact.github,
    contact.portfolio,
  ].filter(Boolean).join("  ·  ");

  return (
    <Document title={`${profile.sender_name ?? "Candidate"} Resume`}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.name}>{profile.sender_name ?? "Candidate"}</Text>
        {contactLine && <Text style={styles.contact}>{contactLine}</Text>}
        {resume.summary && (
          <View style={styles.section}>
            <Text style={styles.heading}>Profile</Text>
            <Text>{resume.summary}</Text>
          </View>
        )}
        {resume.skills.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.heading}>Skills</Text>
            <Text style={styles.skills}>{resume.skills.join("  ·  ")}</Text>
          </View>
        )}
        {resume.experience.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.heading}>Experience</Text>
            {resume.experience.map((role, index) => (
              <View style={styles.role} key={`${role.company}-${role.title}-${index}`}>
                <Text style={styles.roleTitle}>{role.title} — {role.company}</Text>
                <Text style={styles.meta}>
                  {[role.start && `${role.start}–${role.end ?? "Present"}`, role.location].filter(Boolean).join(" · ")}
                </Text>
                {role.bullets.map((bullet, bulletIndex) => (
                  <Text style={styles.bullet} key={bulletIndex}>• {bullet}</Text>
                ))}
              </View>
            ))}
          </View>
        )}
        {resume.education.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.heading}>Education</Text>
            {resume.education.map((item, index) => (
              <Text key={index}>
                {[item.degree, item.school, item.year].filter(Boolean).join(" — ")}
              </Text>
            ))}
          </View>
        )}
        {resume.certifications.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.heading}>Certifications</Text>
            <Text>{resume.certifications.join("  ·  ")}</Text>
          </View>
        )}
      </Page>
    </Document>
  );
}

export function renderResumePdf(resume: Resume, profile: Profile): Promise<Buffer> {
  return renderToBuffer(<ResumeDocument resume={resume} profile={profile} />);
}
