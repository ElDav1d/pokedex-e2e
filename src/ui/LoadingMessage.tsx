import React from 'react'

interface LoadingMessageProps {
	message: string
}

const LoadingMessage: React.FC<LoadingMessageProps> = ({ message }) => {
	return <h3 className="my-4 text-center text-gray-500">{message}</h3>
}

export default LoadingMessage
