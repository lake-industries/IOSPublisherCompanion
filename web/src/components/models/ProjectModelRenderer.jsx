import React, { useState, useEffect } from 'react'
import SolarPanelModel from './SolarPanelModel'
import { getCachedModel } from '../../utils/modelStorage'
import { fetchModelFromGitHub } from '../../utils/github'

// Hardcoded registry of built-in models
const HARDCODED_MODELS = {
  'solar-panel': {
    name: 'Solar Panel',
    component: SolarPanelModel,
    description: 'Interactive solar panel efficiency modeling',
    builtIn: true
  },
  'piano': {
    name: 'Piano Synth',
    component: null,
    description: 'Music synthesis and looping',
    builtIn: true
  },
}

/**
 * Get model from registry (checks multiple sources)
 * Priority: hardcoded > cached > GitHub
 */
const getModelFromRegistry = async (projectType, gitHubImport) => {
  // Check hardcoded models first
  if (HARDCODED_MODELS[projectType]) {
    return HARDCODED_MODELS[projectType];
  }

  // Check local cache
  const cached = getCachedModel(projectType);
  if (cached) {
    return cached;
  }

  // If projectType is 'import', fetch from GitHub repo
  if (projectType === 'import' && gitHubImport) {
    try {
      const modelConfig = await fetchModelFromGitHub(
        gitHubImport.owner,
        gitHubImport.repo,
        gitHubImport.branch
      );
      return modelConfig;
    } catch (error) {
      console.error('Failed to import model from GitHub:', error);
      return null;
    }
  }

  return null;
};

// Component to render the appropriate model based on project type
export default function ProjectModelRenderer({ project }) {
  const [model, setModel] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!project) return

    const loadModel = async () => {
      setLoading(true)
      setError(null)
      
      try {
        const projectType = project.projectType || 'default'
        const loadedModel = await getModelFromRegistry(projectType, project.gitHubImport)
        setModel(loadedModel)
      } catch (err) {
        setError(err.message)
        console.error('Error loading model:', err)
      } finally {
        setLoading(false)
      }
    }

    loadModel()
  }, [project?.projectType, project?.gitHubImport?.repo])

  if (!project) return null
  if (loading) return <div style={styles.loading}>Loading model...</div>
  if (error) return <div style={styles.error}>Error: {error}</div>
  if (!model || !model.component) return null

  const ModelComponent = model.component
  return <ModelComponent project={project} />
}

const styles = {
  loading: {
    padding: '20px',
    textAlign: 'center',
    color: '#666'
  },
  error: {
    padding: '20px',
    backgroundColor: '#fee',
    color: '#c33',
    borderRadius: '6px',
    fontSize: '14px'
  }
}

export { HARDCODED_MODELS }

